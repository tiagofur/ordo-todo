import Foundation
import Testing
@testable import OrdoTodo

/// Contratos de decode (ODD 053 S5, portado del harness CONTRACTS de ODD
/// 052 T10): el bug histórico era un default que rompía TODO el decode).
@Suite("Contratos de decode")
struct ContractDecodingTests {
    private var decoder: JSONDecoder {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }

    @Test("Payload mínimo de tarea: defaults sin romper el decode")
    func minimalTask() throws {
        let data = Data(#"{"id": "t1", "title": "Mínima"}"#.utf8)
        let task = try decoder.decode(TodayTask.self, from: data)
        #expect(task.id == "t1")
        #expect(task.status == "TODO")
        #expect(task.priority == "MEDIUM")
        #expect(task.subTasks.isEmpty)
        #expect(task.pendingSync == false)
        #expect(!task.isDone)
    }

    @Test("Payload completo con snake_case")
    func fullTaskSnakeCase() throws {
        let json = """
        {"id": "t2", "title": "Con todo", "status": "COMPLETED",
         "priority": "HIGH", "dueDate": "2026-11-20",
         "scheduledDate": "2026-11-14", "scheduledTime": "10:30",
         "estimatedMinutes": 45,
         "project": {"id": "p1", "name": "Casa"},
         "subTasks": [{"id": "s1", "status": "COMPLETED"},
                      {"id": "s2"}]}
        """
        let task = try decoder.decode(TodayTask.self,
                                      from: Data(json.utf8))
        #expect(task.isDone)
        #expect(task.scheduledTime == "10:30")
        #expect(task.estimatedMinutes == 45)
        #expect(task.project?.name == "Casa")
        #expect(task.doneSubTasks == 1)
    }

    @Test("pendingSync viaja en el roundtrip local (nunca lo manda la API)")
    func pendingSyncRoundtrip() throws {
        let original = TodayTask(id: "local", title: "Offline",
                                 pendingSync: true)
        let data = try JSONEncoder().encode(original)
        #expect(try decoder.decode(TodayTask.self, from: data).pendingSync)
    }

    @Test("Respuesta del día con los cuatro buckets visibles")
    func todayResponse() throws {
        let json = """
        {"overdue": [{"id": "1", "title": "a"}],
         "dueToday": [{"id": "2", "title": "b"}],
         "scheduledToday": [{"id": "3", "title": "c", "scheduledTime": "08:00"}],
         "available": [{"id": "4", "title": "d"}],
         "notYetAvailable": [{"id": "5", "title": "e"}]}
        """
        let response = try decoder.decode(TodayResponse.self,
                                          from: Data(json.utf8))
        #expect(response.overdue.count == 1)
        #expect(response.dueToday.count == 1)
        #expect(response.scheduledToday.count == 1)
        #expect(response.available.count == 1)
        let sections = sectionToday(response)
        #expect(sections.map(\.kind)
            == [.overdue, .morning, .anytime])
    }
}
