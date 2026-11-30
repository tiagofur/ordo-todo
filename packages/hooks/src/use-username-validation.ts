import { useState, useCallback, useEffect, useRef } from 'react';
import type { ApiClient } from './types';

interface UsernameValidationResult {
  isValid: boolean;
  isAvailable: boolean | null;
  message: string;
  isLoading: boolean;
}

interface UseUsernameValidationOptions {
  apiClient: ApiClient;
  minLength?: number;
  maxLength?: number;
  debounceMs?: number;
  /** Current user's username - if provided, this username is always considered "available" */
  currentUsername?: string;
}

export function useUsernameValidation({
  apiClient,
  minLength = 3,
  maxLength = 20,
  debounceMs = 500,
  currentUsername,
}: UseUsernameValidationOptions) {
  const [validationResult, setValidationResult] = useState<UsernameValidationResult>({
    isValid: false,
    isAvailable: null,
    message: '',
    isLoading: false,
  });

  const [lastCheckedUsername, setLastCheckedUsername] = useState<string>('');

  // Enhanced regex for better username validation
  const usernameRegex = /^[a-z0-9_-]+$/;

  const validateFormat = useCallback((username: string): { isValid: boolean; message: string } => {
    if (!username || username.length === 0) {
      return { isValid: false, message: 'Username is required' };
    }

    if (username.length < minLength) {
      return { isValid: false, message: `Username must be at least ${minLength} characters` };
    }

    if (username.length > maxLength) {
      return { isValid: false, message: `Username must be less than ${maxLength} characters` };
    }

    if (!usernameRegex.test(username)) {
      return {
        isValid: false,
        message: 'Username can only contain lowercase letters, numbers, hyphens, and underscores',
      };
    }

    // Additional validation rules
    if (username.startsWith('_') || username.startsWith('-')) {
      return { isValid: false, message: 'Username cannot start with underscore or hyphen' };
    }

    if (username.endsWith('_') || username.endsWith('-')) {
      return { isValid: false, message: 'Username cannot end with underscore or hyphen' };
    }

    if (username.includes('--') || username.includes('__')) {
      return { isValid: false, message: 'Username cannot contain consecutive hyphens or underscores' };
    }

    return { isValid: true, message: 'Username format is valid' };
  }, [minLength, maxLength]);

  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  // Debounced function to check username availability
  const checkUsernameAvailability = useCallback(
    async (username: string) => {
      // Clear existing timeout
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }

      // custom debounce using setTimeout
      timeoutRef.current = setTimeout(async () => {
        // Don't check if it's the same as last checked
        if (username === lastCheckedUsername) {
          return;
        }

        // If username matches current user's username, consider it available
        if (currentUsername && username === currentUsername) {
          setValidationResult({
            isValid: true,
            isAvailable: true,
            message: 'This is your current username',
            isLoading: false,
          });
          setLastCheckedUsername(username);
          return;
        }

        if (!mountedRef.current) return;
        setValidationResult(prev => ({ ...prev, isLoading: true }));

        try {
          // Usar el cliente inyectado (ruta correcta + auth/CSRF del cliente).
          // Antes: fetch a '/api/v1/auth/check-username' relativo al origen
          // WEB (no existe tal ruta en Next) → 404 → fail-open.
          if (typeof apiClient?.checkUsernameAvailability !== 'function') {
            throw new Error('apiClient.checkUsernameAvailability not available');
          }
          const data = await apiClient.checkUsernameAvailability(username);
          if (!mountedRef.current) return;
          setValidationResult({
            isValid: true,
            isAvailable: data.available,
            message: data.available ? 'Username is available!' : 'Username is already taken',
            isLoading: false,
          });
          setLastCheckedUsername(username);
        } catch (error) {
          console.warn('Username availability check failed:', error);
          if (!mountedRef.current) return;
          // Fail-closed: no afirmar "disponible" si no se pudo verificar
          // (antes un username tomado pasaba la validación cliente).
          setValidationResult({
            isValid: true,
            isAvailable: null,
            message: 'Could not verify availability — try again',
            isLoading: false,
          });
        }
      }, debounceMs);
    },
    [apiClient, lastCheckedUsername, debounceMs, currentUsername]
  );

  const validateUsername = useCallback(
    async (username: string) => {
      const formatValidation = validateFormat(username);

      if (!formatValidation.isValid) {
        setValidationResult({
          isValid: false,
          isAvailable: false,
          message: formatValidation.message,
          isLoading: false,
        });
        return;
      }

      // Check availability for valid usernames
      if (username.length >= minLength) {
        await checkUsernameAvailability(username);
      } else {
        setValidationResult({
          isValid: false,
          isAvailable: false,
          message: formatValidation.message,
          isLoading: false,
        });
      }
    },
    [validateFormat, checkUsernameAvailability, minLength]
  );

  const resetValidation = useCallback(() => {
    setValidationResult({
      isValid: false,
      isAvailable: null,
      message: '',
      isLoading: false,
    });
    setLastCheckedUsername('');
  }, []);

  return {
    validationResult,
    validateUsername,
    resetValidation,
  };
}

// Helper function to generate username suggestions
export function generateUsernameSuggestions(baseName: string): string[] {
  const base = baseName.toLowerCase().replace(/[^a-z0-9]/g, '').substring(0, 10);
  const suggestions = [];
  const randomNumbers = [123, 456, 789, 2024, 2025];
  const suffixes = ['', '_', '-', '___', '__', 'dev', 'app', 'user'];

  for (let i = 0; i < 5; i++) {
    const randomNum = randomNumbers[Math.floor(Math.random() * randomNumbers.length)];
    const suffix = suffixes[Math.floor(Math.random() * suffixes.length)];
    suggestions.push(`${base}${suffix}${randomNum}`);
  }

  return [...new Set(suggestions)].slice(0, 5);
}