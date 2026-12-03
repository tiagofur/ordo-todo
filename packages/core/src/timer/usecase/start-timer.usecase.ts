import { TimeSession, SessionType } from "../model/time-session.entity";
import { TimerRepository } from "../provider/timer.repository";
import { TaskRepository } from "../../tasks/provider/task.repository";

export class StartTimerUseCase {
    constructor(
        private timerRepository: TimerRepository,
        private taskRepository: TaskRepository
    ) { }

    async execute(
        userId: string,
        taskId?: string,
        type: SessionType = "WORK",
        durationMinutes?: number
    ): Promise<TimeSession> {
        // Check if there is already an active session
        const activeSession = await this.timerRepository.findActiveSession(userId);
        if (activeSession) {
            // Automatically stop the previous session as interrupted
            const stoppedSession = activeSession.stop(new Date(), false, true);
            await this.timerRepository.update(stoppedSession);
        }

        const session = TimeSession.create({
            userId,
            taskId,
            startedAt: new Date(),
            type,
            // Client-suggested planned length (mobile presets); absent means
            // the server-owned Pomodoro preferences rule. stop() recalculates
            // duration from wall time, so this is the planned value only.
            ...(durationMinutes ? { duration: durationMinutes } : {}),
        });

        const createdSession = await this.timerRepository.create(session);

        // Update task status to IN_PROGRESS if it's a WORK session and taskId is provided.
        // Solo owner/assignee pueden mutar el status: un VIEWER del workspace
        // puede trackear tiempo (dato personal) pero no escribir en la tarea ajena.
        if (type === "WORK" && taskId) {
            const task = await this.taskRepository.findById(taskId);
            const canMutateStatus =
                task &&
                (task.props.ownerId === userId ||
                    task.props.assigneeId === userId);
            if (canMutateStatus && task.props.status === "TODO") {
                const updatedTask = task.updateStatus("IN_PROGRESS");
                await this.taskRepository.update(updatedTask);
            }
        }

        return createdSession;
    }
}
