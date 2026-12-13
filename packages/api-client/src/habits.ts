import type { Habit, TodayHabitsResponse } from './types';

/**
 * Habits list from a `GET /habits/today` payload. The endpoint returns
 * `{ habits, grouped, summary }`; older clients assumed a bare array and
 * rendered an empty list. Accepts both shapes defensively.
 */
export function extractTodayHabits(
  data: TodayHabitsResponse | Habit[] | null | undefined,
): Habit[] {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  return Array.isArray(data.habits) ? data.habits : [];
}
