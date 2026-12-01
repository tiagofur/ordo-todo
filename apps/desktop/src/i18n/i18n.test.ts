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

  it('transforms ICU plural strings cleanly for Billing trial banners in es/en/pt-br', async () => {
    await i18n.changeLanguage('es');
    expect(i18n.t('Billing.currentPlan.trial', { days: 1, count: 1 })).toBe(
      'Prueba de Ordo Pro — termina en 1 día',
    );
    expect(i18n.t('Billing.currentPlan.trial', { days: 7, count: 7 })).toBe(
      'Prueba de Ordo Pro — termina en 7 días',
    );
    expect(
      i18n.t('Billing.currentPlan.trialBannerTitle', { days: 7, count: 7 }),
    ).not.toContain('{');

    await i18n.changeLanguage('en');
    expect(i18n.t('Billing.currentPlan.trial', { days: 1, count: 1 })).toBe(
      'Ordo Pro trial — ends in 1 day',
    );
    expect(i18n.t('Billing.currentPlan.trial', { days: 7, count: 7 })).toBe(
      'Ordo Pro trial — ends in 7 days',
    );

    await i18n.changeLanguage('pt-br');
    expect(
      i18n.t('Billing.currentPlan.trialBannerTitle', { days: 1, count: 1 }),
    ).toContain('1 dia restante');
    expect(
      i18n.t('Billing.currentPlan.trialBannerTitle', { days: 7, count: 7 }),
    ).toContain('7 dias restantes');
    expect(
      i18n.t('Billing.currentPlan.trialBannerTitle', { days: 7, count: 7 }),
    ).not.toContain('{');

    await i18n.changeLanguage('en');
  });
});
