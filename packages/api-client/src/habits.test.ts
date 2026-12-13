import { describe, expect, it } from 'vitest';
import { extractTodayHabits } from './habits';
import type { Habit, TodayHabitsResponse } from './types';

const habit = { id: 'h1', name: 'Agua' } as Habit;

describe('extractTodayHabits', () => {
  it('lee habits del payload real { habits, grouped, summary }', () => {
    const payload = {
      habits: [habit],
      grouped: { MORNING: [], AFTERNOON: [], EVENING: [], ANYTIME: [habit] },
      summary: { total: 1, completed: 0, remaining: 1, percentage: 0 },
    } as unknown as TodayHabitsResponse;
    expect(extractTodayHabits(payload)).toEqual([habit]);
  });

  it('acepta un array (forma antigua)', () => {
    expect(extractTodayHabits([habit])).toEqual([habit]);
  });

  it('vacío para null/undefined/forma inesperada', () => {
    expect(extractTodayHabits(undefined)).toEqual([]);
    expect(extractTodayHabits(null)).toEqual([]);
    expect(extractTodayHabits({} as TodayHabitsResponse)).toEqual([]);
  });
});
