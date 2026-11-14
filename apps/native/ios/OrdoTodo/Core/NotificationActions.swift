import Foundation
import UserNotifications

/// Acciones de las notificaciones de tarea (ODD 054 T1): **Completar** y
/// **Posponer a mañana** se ejecutan SIN abrir la app (acción en background:
/// el sistema da ~30 s). El mapeo de posponer vive en `postponeToTomorrowPatch`
/// (DayModels), el mismo que usa el swipe de Hoy — contrato verificado en #529.
final class TaskNotificationHandler: NSObject, UNUserNotificationCenterDelegate {
    static let shared = TaskNotificationHandler()

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let action = response.actionIdentifier
        let taskId = response.notification.request.content.userInfo["taskId"]
            as? String
        guard let taskId,
              action == NotificationScheduler.taskCompleteAction
                  || action == NotificationScheduler.taskTomorrowAction
        else {
            completionHandler()
            return
        }
        let session = SessionStore()
        let client = ApiClient(baseURL: OrdoConfig.baseURL, session: session)
        Task {
            if action == NotificationScheduler.taskCompleteAction {
                await MainActor.run {
                    Outbox.shared.enqueue(.statusFlip(
                        taskId: taskId, done: true,
                        at: Date().timeIntervalSince1970))
                }
                _ = await Outbox.shared.drain(client: client)
            } else {
                await postpone(taskId: taskId, client: client)
            }
            completionHandler()
        }
    }

    /// Con la app en primer plano, el aviso se muestra igual (banner+sonido).
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler:
            @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }

    private func postpone(taskId: String, client: ApiClient) async {
        struct TaskDates: Decodable {
            var dueDate: String?
            var scheduledDate: String?
        }
        guard let task = try? await client.get("/tasks/\(taskId)",
                                                as: TaskDates.self)
        else { return }
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        let todayKey = f.string(from: Date())
        let tomorrow = Calendar.current.date(byAdding: .day, value: 1,
                                             to: Date()) ?? Date()
        let patch = postponeToTomorrowPatch(
            dueDate: task.dueDate, scheduledDate: task.scheduledDate,
            todayKey: todayKey, tomorrowKey: f.string(from: tomorrow))
        guard let body = try? JSONSerialization.data(withJSONObject: patch)
        else { return }
        _ = try? await client.patch("/tasks/\(taskId)", body: body)
    }
}
