import { describe, it, expect } from 'vitest';
import i18n, { changeLanguage } from './index';

describe('i18n pt-br locale resolution (#550)', () => {
  it('resolves lowercase pt-br to Portuguese instead of falling back to English', async () => {
    await i18n.changeLanguage('pt-br');
    expect(i18n.resolvedLanguage).toBe('pt-br');
  });

  it('resolves mixed-case pt-BR to pt-br via lowerCaseLng', async () => {
    await i18n.changeLanguage('pt-BR');
    expect(i18n.resolvedLanguage).toBe('pt-br');
  });

  it('changeLanguage helper persists and resolves pt-br', async () => {
    changeLanguage('pt-br');
    await i18n.changeLanguage('pt-br');
    expect(i18n.resolvedLanguage).toBe('pt-br');
    expect(localStorage.getItem('ordo-language')).toBe('pt-br');
    await i18n.changeLanguage('en');
  });
});
