import { DailyMetrics } from "../model/daily-metrics.entity";
import {
    AnalyticsRepository,
    DailyMetricsDeltas,
} from "../provider/analytics.repository";

export interface UpdateDailyMetricsInput {
    userId: string;
    date: Date;
    tasksCreated?: number;
    tasksCompleted?: number;
    subtasksCompleted?: number;
    minutesWorked?: number;
    pomodorosCompleted?: number;
    shortBreaksCompleted?: number;
    longBreaksCompleted?: number;
    breakMinutes?: number;
    focusScore?: number;
}

export class UpdateDailyMetricsUseCase {
    constructor(private analyticsRepository: AnalyticsRepository) { }

    async execute(input: UpdateDailyMetricsInput): Promise<DailyMetrics> {
        // Normalize date to start of day (ignore time)
        const normalizedDate = new Date(input.date);
        normalizedDate.setHours(0, 0, 0, 0);

        // Incrementos atómicos en el repositorio (antes: findByDate →
        // mutar entidad → save con valores absolutos; dos writers
        // concurrentes se pisaban y el primer write del día podía dar
        // P2002 → 500 en stop/complete).
        const deltas: DailyMetricsDeltas = {};
        if (input.tasksCreated) deltas.tasksCreated = input.tasksCreated;
        if (input.tasksCompleted) deltas.tasksCompleted = input.tasksCompleted;
        if (input.subtasksCompleted) deltas.subtasksCompleted = input.subtasksCompleted;
        if (input.minutesWorked) deltas.minutesWorked = input.minutesWorked;
        if (input.pomodorosCompleted) deltas.pomodorosCompleted = input.pomodorosCompleted;
        if (input.shortBreaksCompleted) deltas.shortBreaksCompleted = input.shortBreaksCompleted;
        if (input.longBreaksCompleted) deltas.longBreaksCompleted = input.longBreaksCompleted;
        if (input.breakMinutes) deltas.breakMinutes = input.breakMinutes;
        if (input.focusScore !== undefined) {
            deltas.focusScore = Math.max(0, Math.min(1, input.focusScore));
        }

        await this.analyticsRepository.incrementMetrics(
            input.userId,
            normalizedDate,
            deltas,
        );

        const metrics = await this.analyticsRepository.findByDate(
            input.userId,
            normalizedDate,
        );
        return metrics ?? DailyMetrics.create({
            userId: input.userId,
            date: normalizedDate,
        });
    }
}
