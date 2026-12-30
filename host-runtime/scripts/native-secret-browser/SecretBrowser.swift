// Generic AX adapter. No focus, clipboard, keyboard simulation, screenshots,
// browser runtime sockets or AXValue reads on fields. Values arrive only after
// successful prepare, through the owning bridge's inherited anonymous stdin.
import Foundation
// Distributed only inside the independently signed host runtime package.
import AppKit
import ApplicationServices
import Security
import CryptoKit

// A kernel lease serializes native fills across local client sessions. The OS
// releases it even when a bridge/helper crashes; no stale PID-file takeover or
// concurrent username/password setters are possible.
final class NativeLease {
    let descriptor: Int32
    init() throws {
        let directory = URL(fileURLWithPath: CommandLine.arguments[0])
            .deletingLastPathComponent().deletingLastPathComponent()
        let file = directory.appendingPathComponent("active.lock").path
        descriptor = Darwin.open(file, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
        guard descriptor >= 0 else { throw Stop.failed("adapter_error") }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0, metadata.st_uid == getuid(),
              (metadata.st_mode & 0o077) == 0, (metadata.st_mode & S_IFMT) == S_IFREG,
              flock(descriptor, LOCK_EX | LOCK_NB) == 0 else {
            Darwin.close(descriptor)
            throw Stop.failed("browser_unavailable")
        }
    }
    deinit { Darwin.close(descriptor) }
}

enum Stop: Error {
    case failed(String)
    case ambiguous(AmbiguousTarget)
    case unavailable(String)
    case bounded(WalkDiagnostic)
}
// Only these closed structural dimensions may leave the native process. They
// contain no app/page identity, DOM attributes, URLs, paths or field values.
enum AmbiguousTarget: String { case tab, frame, field, button }
enum WalkStage: String { case documentDiscovery = "document_discovery", frameDiscovery = "frame_discovery", fieldResolution = "field_resolution", activationResolution = "activation_resolution" }
enum WalkLimit: String { case nodeCount = "node_count", deadline }
struct WalkDiagnostic { let stage: WalkStage; let limit: WalkLimit }
// CSS centers identify native edits relative to this WebArea. They are
// never mouse coordinates. AX bounds are in display points and can differ
// from CSS pixels under zoom, so check both axes against the viewport.
struct ControlPlan: Decodable {
    let count: Int
    let width: Int?
    let height: Int?
    let points: [[Int]]?
}
struct Field: Decodable { let fieldKey: String; let id: String?; let passwordInput: Bool?; var accessibleName: String? = nil; var controls: ControlPlan? = nil }
struct FrameTarget: Decodable { let targetOrigin: String; let targetUrlSha256: String }
struct Step: Decodable {
    let targetOrigin: String
    let targetUrlSha256: String
    let fields: [Field]
    let activationId: String?
    let submitId: String?
    var frames: [FrameTarget]? = nil
}
struct Request: Decodable {
    let command: String
    let clientFamily: String?
    let steps: [Step]?
    let values: [String: String]?
}
func reply(_ status: String, _ reason: String? = nil, _ diagnostic: WalkDiagnostic? = nil,
           application: String? = nil, accessOwner: String? = nil, ambiguity: AmbiguousTarget? = nil, tabSelectionAttempted: Bool = false) {
    var object: [String: Any] = ["status": status]
    if let reason = reason { object["reasonCode"] = reason }
    if tabSelectionAttempted { object["tabSelectionAttempted"] = true }
    if let application = application { object["application"] = application }
    if let accessOwner = accessOwner { object["accessOwner"] = accessOwner }
    if let ambiguity = ambiguity { object["diagnostic"] = ["stage": ambiguity.rawValue] }
    if let diagnostic = diagnostic {
        object["diagnostic"] = ["stage": diagnostic.stage.rawValue, "limit": diagnostic.limit.rawValue]
    }
    if let data = try? JSONSerialization.data(withJSONObject: object) {
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data([10]))
    }
}
func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}
func text(_ element: AXUIElement, _ name: String) -> String? {
    return attribute(element, name) as? String
}
func elementAttribute(_ element: AXUIElement, _ name: String) -> AXUIElement? {
    guard let value = attribute(element, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}
func children(_ element: AXUIElement) -> [AXUIElement] {
    return attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
}
func rectangle(_ element: AXUIElement) -> CGRect? {
    guard let position = attribute(element, kAXPositionAttribute),
          let size = attribute(element, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero
    var extent = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &point),
          AXValueGetValue(size as! AXValue, .cgSize, &extent),
          extent.width > 0, extent.height > 0 else { return nil }
    return CGRect(origin: point, size: extent)
}
func documentURL(_ element: AXUIElement, webAreaConfirmed: Bool = false) -> String? {
    // AXURL is read only for a WebArea, never an input's value.
    guard webAreaConfirmed || text(element, kAXRoleAttribute) == "AXWebArea" else { return nil }
    let value = attribute(element, "AXURL")
    if let url = value as? URL { return url.absoluteString }
    return value as? String
}
func matchesTarget(_ raw: String?, _ targetOrigin: String, _ targetUrlSha256: String) -> Bool {
    guard let raw = raw, let url = URL(string: raw), url.scheme == "https",
          url.user == nil, url.password == nil, let host = url.host else { return false }
    let port = url.port.map { $0 == 443 ? "" : ":" + String($0) } ?? ""
    let origin = "https://" + (host.contains(":") && !host.hasPrefix("[") ? "[" + host + "]" : host) + port
    let digest = SHA256.hash(data: Data(raw.utf8)).map { String(format: "%02x", $0) }.joined()
    return origin == targetOrigin && digest == targetUrlSha256
}
func matches(_ raw: String?, _ step: Step) -> Bool { return matchesTarget(raw, step.targetOrigin, step.targetUrlSha256) }
func matches(_ raw: String?, _ frame: FrameTarget) -> Bool { return matchesTarget(raw, frame.targetOrigin, frame.targetUrlSha256) }

func belongs(_ child: AXUIElement, to ancestor: AXUIElement) -> Bool {
    var cursor: AXUIElement? = child
    for _ in 0..<128 {
        guard let current = cursor else { return false }
        if CFEqual(current, ancestor) { return true }
        cursor = elementAttribute(current, kAXParentAttribute)
    }
    return false
}
func visible(_ element: AXUIElement, in document: AXUIElement) -> Bool {
    guard (attribute(element, "AXHidden") as? Bool) != true,
          let frame = rectangle(element), let page = rectangle(document),
          frame.intersects(page) else { return false }
    return true
}

func matchesField(_ element: AXUIElement, _ field: Field) -> Bool {
    if let name = field.accessibleName {
        // Inputs may have neither a DOM id nor a native title. Chromium can
        // expose the only label of an ordinary input as AXPlaceholderValue.
        // Use it only when the edit itself has no explicit title/description;
        // never match surrounding text, position or the actual AXValue.
        guard field.id == nil, field.passwordInput != true,
              ["AXTextField", "AXTextArea"].contains(text(element, kAXRoleAttribute) ?? "") else { return false }
        let title = text(element, kAXTitleAttribute).flatMap { $0.isEmpty ? nil : $0 }
        let description = title ?? text(element, kAXDescriptionAttribute).flatMap { $0.isEmpty ? nil : $0 }
        if let description = description { return description.precomposedStringWithCanonicalMapping == name }
        // A password without a native label keeps the separate secure-role
        // locator. Do not reinterpret an unlabeled secure edit as an ordinary
        // field based on its placeholder. controls() still checks ambiguity,
        // visibility and writability, and fill() rechecks the same object.
        guard text(element, kAXSubroleAttribute) != kAXSecureTextFieldSubrole else { return false }
        return text(element, "AXPlaceholderValue")?.precomposedStringWithCanonicalMapping == name
    }
    // AXSecureTextField is Chromium's native representation of a password
    // input, not its accessible label or its (unread) current value. Reject
    // malformed mixed locators rather than weakening id-bound grants.
    if field.passwordInput == true {
        return field.id == nil && text(element, kAXRoleAttribute) == "AXTextField"
            && text(element, kAXSubroleAttribute) == kAXSecureTextFieldSubrole
    }
    return field.id != nil && text(element, "AXDOMIdentifier") == field.id
}

// Keep the 12,000 unique-node ceiling and a 30-second walk. Monotonic time
// also bounds metadata filtering after the walk; wall-clock changes and another
// root alias must not restart a discovery budget. This internal type has no
// Request/JSON representation and provides no caller-controlled budget override.
struct WalkBudget {
    let stage: WalkStage
    let deadline: TimeInterval
    // Accessibility can be slow under load. Keep the independent node
    // ceiling and leave the enclosing field wait time to examine the result.
    init(stage: WalkStage, deadline: TimeInterval = ProcessInfo.processInfo.systemUptime + 30) {
        self.stage = stage; self.deadline = deadline
    }
    func check(_ queued: Int) throws {
        if queued > 12000 { throw Stop.bounded(WalkDiagnostic(stage: stage, limit: .nodeCount)) }
        if ProcessInfo.processInfo.systemUptime > deadline { throw Stop.bounded(WalkDiagnostic(stage: stage, limit: .deadline)) }
    }
}
func walk(_ root: AXUIElement, stopAtWebArea: Bool = false, stage: WalkStage = .fieldResolution) throws -> [AXUIElement] {
    return try walkRoots([root], stopAtWebArea: stopAtWebArea, budget: WalkBudget(stage: stage))
}
func walkRoots(_ roots: [AXUIElement], stopAtWebArea: Bool = false, budget: WalkBudget) throws -> [AXUIElement] {
    var queue: [AXUIElement] = []
    var result: [AXUIElement] = []
    var index = 0
    var callbacks = kCFTypeSetCallBacks
    guard let seen = CFSetCreateMutable(kCFAllocatorDefault, 0, &callbacks) else { throw Stop.failed("adapter_error") }
    func enqueue(_ element: AXUIElement) throws {
        let pointer = Unmanaged.passUnretained(element).toOpaque()
        if CFSetContainsValue(seen, pointer) { return }
        try budget.check(queue.count + 1)
        CFSetAddValue(seen, pointer)
        queue.append(element)
    }
    for root in roots { try enqueue(root) }
    while index < queue.count {
        try budget.check(queue.count)
        let current = queue[index]
        index += 1
        if budget.stage == .documentDiscovery {
            // A web document is a discovery result, never a subtree to search
            // for another tab. In particular, unrelated Chrome/Codex content
            // must not exhaust the allowance before the target URL is chosen.
            // Keep traversing non-HTTP shell WebAreas: an embedded browser can
            // live beneath a native/custom-URL Electron shell.
            if text(current, kAXRoleAttribute) == "AXWebArea" {
                let url = documentURL(current, webAreaConfirmed: true)
                if url != nil { result.append(current) }
                // In signed Chrome a WebArea is the end of a tab search,
                // including a loading, internal or URL-less document.
                // Electron still needs its custom shell WebArea traversed.
                if stopAtWebArea || url?.hasPrefix("https://") == true || url?.hasPrefix("http://") == true { continue }
            }
        } else {
            result.append(current)
            if stopAtWebArea && !CFEqual(roots[0], current) && text(current, kAXRoleAttribute) == "AXWebArea" { continue }
        }
        for child in children(current) { try enqueue(child) }
    }
    try budget.check(queue.count)
    return result
}

final class Session {
    let lease: NativeLease
    let application: NSRunningApplication
    let appElement: AXUIElement
    let steps: [Step]
    let window: AXUIElement
    let container: AXUIElement
    var rootDocument: AXUIElement
    var frameDocuments: [AXUIElement]
    var document: AXUIElement
    var targets: [AXUIElement]
    var button: AXUIElement?
    var used = false
    let requirement: SecRequirement
    let selectedTab: ChromeTab?

    static func trust(_ application: NSRunningApplication, _ requirement: SecRequirement) -> Bool {
        var code: SecCode?
        let attributes = [kSecGuestAttributePid as String: application.processIdentifier] as CFDictionary
        return SecCodeCopyGuestWithAttributes(nil, attributes, SecCSFlags(), &code) == errSecSuccess
            && code != nil && SecCodeCheckValidity(code!, SecCSFlags(), requirement) == errSecSuccess
    }
    static func documents(_ root: AXUIElement) throws -> [AXUIElement] { return try documentCandidates([root]) }
    static func documentCandidates(_ roots: [AXUIElement], chrome: Bool = false) throws -> [AXUIElement] {
        let budget = WalkBudget(stage: .documentDiscovery)
        let nodes = try walkRoots(roots, stopAtWebArea: chrome, budget: budget)
        let found = try nodes.filter { candidate in
            try budget.check(nodes.count)
            guard documentURL(candidate) != nil, rectangle(candidate) != nil,
                  (attribute(candidate, "AXHidden") as? Bool) != true else { return false }
            // A top-level embedded view can be nested under the Electron shell,
            // but a web document nested in another HTTPS document is an iframe.
            var cursor = elementAttribute(candidate, kAXParentAttribute)
            for _ in 0..<128 {
                try budget.check(nodes.count)
                guard let parent = cursor else { return true }
                if let url = documentURL(parent), url.hasPrefix("https://") || url.hasPrefix("http://") { return false }
                cursor = elementAttribute(parent, kAXParentAttribute)
            }
            return false
        }
        try budget.check(nodes.count)
        return found
    }
    static func applicationDocuments(_ application: AXUIElement, chrome: Bool = false, additionalWindows: [AXUIElement] = []) throws -> [AXUIElement] {
        // Application children and window attributes are independent AX views.
        // Chrome can expose the form's window in AXWindows without exposing it
        // through AXChildren or marking it main/focused. An inactive Electron
        // client can instead expose only AXMainWindow or AXFocusedWindow.
        // Read each view without changing focus, then use the same document
        // identity, exact URL and control checks for every window.
        var roots = [application] + additionalWindows
        roots.append(contentsOf: attribute(application, kAXWindowsAttribute) as? [AXUIElement] ?? [])
        for key in [kAXMainWindowAttribute, kAXFocusedWindowAttribute] {
            if let window = elementAttribute(application, key as String) {
                roots.append(window)
            }
        }
        // Application/main/focused roots commonly overlap. Traverse them once
        // under one budget and deduplicate by native identity, never by URL:
        // two independent tabs at the same URL must remain ambiguous.
        return try documentCandidates(roots, chrome: chrome)
    }
    static func selectDocument(_ sources: [(ax: AXUIElement, chrome: Bool)], step: Step, needsPress: Bool,
                               recoverTab: () throws -> (index: Int, windows: () -> [AXUIElement])? = { nil }) throws -> (Int, AXUIElement) {
        func discover(selected: Int? = nil, windows: [AXUIElement] = []) throws -> (match: (index: Int, document: AXUIElement)?, exposed: Bool) {
            var found: (index: Int, document: AXUIElement)?
            var exposed = false
            for (index, source) in sources.enumerated() {
                let documents = try applicationDocuments(source.ax, chrome: source.chrome,
                                                         additionalWindows: index == selected ? windows : [])
                exposed = exposed || !documents.isEmpty
                for document in documents where matches(documentURL(document), step) {
                    guard found == nil else { throw Stop.ambiguous(.tab) }
                    found = (index, document)
                }
            }
            return (found, exposed)
        }

        let initial = try discover()
        let chromeSources: [Int]
        if let match = initial.match {
            chromeSources = needsPress && sources[match.index].chrome ? [match.index] : []
        } else {
            chromeSources = sources.indices.filter { sources[$0].chrome }
        }

        var observed = initial
        if !chromeSources.isEmpty {
            // Chrome may expose only its shell after AXRole. Basic web AX can
            // also expose a button without AXPress. Ask the admitted Chrome
            // process for web accessibility before any page action or secret.
            // Chromium can handle this signal while AppKit returns an error.
            // Only the newly exposed exact document and controls prove readiness.
            for index in chromeSources {
                _ = AXUIElementSetAttributeValue(sources[index].ax, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
            }
            // Chromium debounces this request for two seconds. Re-scan all
            // admitted surfaces once, so another copy is still ambiguous.
            // There is no ownership token for this Chrome process-wide mode.
            // Sending false could disable another assistive client's access.
            Thread.sleep(forTimeInterval: 2.5)
            observed = try discover()
            if let prior = initial.match {
                guard let current = observed.match, current.index == prior.index,
                      CFEqual(current.document, prior.document) else { throw Stop.failed("target_url_changed") }
            }
        }
        // Only a genuine discovery miss may select a hidden tab. A changed
        // pinned view or duplicate has already failed above. Re-scan every
        // admitted surface after selection, including the embedded client.
        // Chrome can attach its WebArea asynchronously. Poll only the tree,
        // never issue another selection or page action while waiting for it.
        if observed.match == nil, let selected = try recoverTab() {
            let deadline = ProcessInfo.processInfo.systemUptime + 2.5
            repeat {
                observed = try discover(selected: selected.index, windows: selected.windows())
                if let match = observed.match {
                    guard match.index == selected.index else { throw Stop.failed("tab_selection_failed") }
                    return (match.index, match.document)
                }
                Thread.sleep(forTimeInterval: 0.1)
            } while ProcessInfo.processInfo.systemUptime < deadline
            throw Stop.failed("tab_selection_failed")
        }
        guard let match = observed.match else {
            if !observed.exposed { throw Stop.unavailable("accessibility_unavailable") }
            // Observing a different page does not prove that the target moved.
            throw Stop.failed("target_document_unavailable")
        }
        return (match.index, match.document)
    }
    static func boundDocument(_ root: AXUIElement, _ step: Step) throws -> (AXUIElement, [AXUIElement]) {
        var current = root
        var path = [root]
        guard (step.frames?.count ?? 0) <= 4 else { throw Stop.failed("adapter_error") }
        for target in step.frames ?? [] {
            guard target.targetOrigin == step.targetOrigin else { throw Stop.failed("target_origin_changed") }
            // walk stops at immediate WebArea boundaries. Do not search another
            // frame for a matching field or treat a same-origin URL as consent
            // to a different path. Every explicitly requested hop is unique.
            let candidates = try walk(current, stopAtWebArea: true, stage: .frameDiscovery).filter {
                !CFEqual($0, current) && text($0, kAXRoleAttribute) == "AXWebArea"
            }
            let exact = candidates.filter { matches(documentURL($0), target) }
            guard exact.count <= 1 else { throw Stop.ambiguous(.frame) }
            guard let next = exact.first else {
                if candidates.isEmpty || candidates.allSatisfy({ documentURL($0) == nil || documentURL($0) == "about:blank" }) {
                    throw Stop.failed("field_not_found")
                }
                throw Stop.failed("target_url_changed")
            }
            guard visible(next, in: current), belongs(next, to: current),
                  !path.contains(where: { CFEqual($0, next) }) else { throw Stop.failed("target_url_changed") }
            path.append(next)
            current = next
        }
        return (current, path)
    }
    static func checkBoundDocument(_ root: AXUIElement, _ leaf: AXUIElement, _ pinned: [AXUIElement], _ step: Step) throws {
        guard matches(documentURL(root), step) else { throw Stop.failed("target_url_changed") }
        let (current, path) = try boundDocument(root, step)
        guard CFEqual(current, leaf), path.count == pinned.count,
              zip(path, pinned).allSatisfy({ CFEqual($0.0, $0.1) }) else { throw Stop.failed("target_url_changed") }
    }
    static func preparedDocument(_ root: AXUIElement, _ step: Step) throws -> (AXUIElement, [AXUIElement]) {
        let deadline = Date().addingTimeInterval(45)
        while Date() < deadline {
            do { return try boundDocument(root, step) }
            catch Stop.failed("field_not_found") { Thread.sleep(forTimeInterval: 0.1) }
        }
        throw Stop.failed("field_not_found")
    }
    static func observedControls(_ document: AXUIElement, _ nodes: [AXUIElement], _ plan: ControlPlan) throws -> [AXUIElement] {
        guard let page = rectangle(document), !page.isEmpty else { throw Stop.failed("field_not_found") }
        let candidates: [(AXUIElement, CGRect)] = nodes.compactMap { node in
            guard ["AXTextField", "AXTextArea"].contains(text(node, kAXRoleAttribute) ?? ""),
                  belongs(node, to: document), visible(node, in: document),
                  let box = rectangle(node), !box.isEmpty, page.contains(CGPoint(x: box.midX, y: box.midY)) else { return nil }
            return (node, box)
        }
        if let points = plan.points, let width = plan.width, let height = plan.height {
            let sx = page.width / CGFloat(width), sy = page.height / CGFloat(height)
            // A changed viewport must not turn the same point into another
            // destination. A small rounding difference is normal on HiDPI.
            guard abs(sx - sy) * CGFloat(min(width, height)) <= 2 else { throw Stop.failed("field_selector_invalid") }
            return try points.map { point in
                let x = page.minX + sx * CGFloat(point[0]), y = page.minY + sy * CGFloat(point[1])
                let hits = candidates.filter { $0.1.contains(CGPoint(x: x, y: y)) }
                guard hits.count <= 1 else { throw Stop.ambiguous(.field) }
                guard let (edit, box) = hits.first, abs(box.midX - x) <= max(2, sx),
                      abs(box.midY - y) <= max(2, sy) else { throw Stop.failed("field_selector_invalid") }
                return edit
            }
        }
        // The fallback is explicit selection on the empty form. Never take
        // the first N fields when several groups or another edit are visible.
        guard candidates.count <= plan.count else { throw Stop.ambiguous(.field) }
        let row = candidates.sorted { $0.1.minX < $1.1.minX }
        guard row.count == plan.count, let first = row.first else { throw Stop.failed("field_selector_invalid") }
        for (i, entry) in row.enumerated() {
            let (edit, box) = entry
            guard text(edit, kAXRoleAttribute) == "AXTextField",
                  text(edit, kAXSubroleAttribute) == text(first.0, kAXSubroleAttribute),
                  abs(box.width - first.1.width) <= 2, abs(box.height - first.1.height) <= 2,
                  abs(box.minY - first.1.minY) <= 2, i == 0 || row[i - 1].1.maxX <= box.minX
            else { throw Stop.failed("field_selector_invalid") }
        }
        return row.map { $0.0 }
    }
    static func controls(_ document: AXUIElement, _ step: Step) throws -> ([AXUIElement], AXUIElement?) {
        let nodes = try walk(document, stopAtWebArea: true)
        // The traversal includes each iframe's WebArea boundary, but never its
        // controls. Its presence explains a top-document miss without reading
        // the child URL, identifiers or values, and is NOT authority to enter
        // that document. A page can also have an unrelated iframe: report the
        // observed limitation, not a claim that the requested fields are there.
        func find(_ field: Field, button: Bool) throws -> AXUIElement {
            let found = nodes.filter { matchesField($0, field) && belongs($0, to: document) }
            // Inspect boundary visibility only on a miss, so a ready form's
            // repeated pre-setter checks perform no extra native AX requests.
            guard !found.isEmpty else { throw Stop.failed(missingControlReason(document, nodes)) }
            guard found.count == 1 else { throw Stop.ambiguous(button ? .button : .field) }
            return try checked(found[0], button: button)
        }
        func checked(_ target: AXUIElement, button: Bool) throws -> AXUIElement {
            guard (attribute(target, kAXEnabledAttribute) as? Bool) == true, visible(target, in: document) else {
                throw Stop.failed("field_not_found")
            }
            if button {
                guard text(target, kAXRoleAttribute) == kAXButtonRole else { throw Stop.failed("field_selector_invalid") }
                var actions: CFArray?
                guard AXUIElementCopyActionNames(target, &actions) == .success,
                      (actions as? [String])?.contains(kAXPressAction) == true else { throw Stop.failed("submit_press_unavailable") }
            } else {
                guard ["AXTextField", "AXTextArea"].contains(text(target, kAXRoleAttribute) ?? "") else {
                    throw Stop.failed("field_selector_invalid")
                }
                var writable = DarwinBoolean(false)
                guard AXUIElementIsAttributeSettable(target, kAXValueAttribute as CFString, &writable) == .success,
                      writable.boolValue else { throw Stop.failed("field_value_unsettable") }
            }
            return target
        }
        let fields = try step.fields.flatMap { field -> [AXUIElement] in
            guard let plan = field.controls else { return [try find(field, button: false)] }
            return try observedControls(document, nodes, plan).map { try checked($0, button: false) }
        }
        for index in fields.indices {
            guard !fields[..<index].contains(where: { CFEqual($0, fields[index]) }) else { throw Stop.ambiguous(.field) }
        }
        let button = try step.submitId.map { try find(Field(fieldKey: "", id: $0, passwordInput: nil), button: true) }
        return (fields, button)
    }
    static func missingControlReason(_ document: AXUIElement, _ nodes: [AXUIElement]) -> String {
        return nodes.contains {
            !CFEqual($0, document) && text($0, kAXRoleAttribute) == "AXWebArea"
                && visible($0, in: document)
        } ? "nested_document_unbound" : "field_not_found"
    }
    static func preparedControls(_ document: AXUIElement, _ step: Step) throws -> ([AXUIElement], AXUIElement?) {
        let deadline = Date().addingTimeInterval(45)
        var activated = step.activationId == nil
        var missingReason = "field_not_found"
        while Date() < deadline {
            do {
                if !activated, let activationId = step.activationId {
                    let nodes = try walk(document, stopAtWebArea: true, stage: .activationResolution)
                    let matches = nodes.filter {
                        text($0, "AXDOMIdentifier") == activationId && belongs($0, to: document)
                    }
                    guard matches.count <= 1 else { throw Stop.ambiguous(.button) }
                    guard let action = matches.first,
                          (attribute(action, kAXEnabledAttribute) as? Bool) == true,
                          visible(action, in: document) else {
                        missingReason = matches.isEmpty ? missingControlReason(document, nodes) : "field_not_found"
                        Thread.sleep(forTimeInterval: 0.1)
                        continue
                    }
                    var actions: CFArray?
                    guard AXUIElementCopyActionNames(action, &actions) == .success,
                          (actions as? [String])?.contains(kAXPressAction) == true,
                          AXUIElementPerformAction(action, kAXPressAction as CFString) == .success else {
                        throw Stop.failed("field_write_failed")
                    }
                    // The activation is exact and value-free. Perform it once,
                    // then wait for the same document to expose the bound fields.
                    activated = true
                    Thread.sleep(forTimeInterval: 0.1)
                }
                return try controls(document, step)
            } catch Stop.failed(let reason) where reason == "field_not_found" || reason == "nested_document_unbound" {
                // Preserve the ordinary readiness grace: an unrelated iframe
                // must not make a still-loading top-level form fail early.
                // Only the last observed miss explains the final refusal.
                missingReason = reason
                Thread.sleep(forTimeInterval: 0.1)
            }
        }
        throw Stop.failed(missingReason)
    }
    // Browser admission is independent of the field locator. Otherwise a
    // perfectly exact #id silently excludes Chrome while a password-role
    // locator admits it. Signature, unique document and pinned object checks
    // below still apply to every candidate; no focus/profile fallback is used.
    static func applicationIdentities(_ family: String?) throws -> [(String, String)] {
        switch family {
        case "codex": return [("com.openai.codex", "2DC432GLL2"), ("com.google.Chrome", "EQHXZ8M8AV")]
        case "claude-code": return [("com.anthropic.claudefordesktop", "Q6L2SF6YDW"), ("com.google.Chrome", "EQHXZ8M8AV")]
        default: throw Stop.unavailable("client_unsupported")
        }
    }
    static func verifiedApplications(
        _ running: [NSRunningApplication], identities: [(String, String)]
    ) throws -> [(application: NSRunningApplication, requirement: SecRequirement, chrome: Bool)] {
        let candidates = running.compactMap { app in
            identities.first(where: { $0.0 == app.bundleIdentifier }).map { (app, $0) }
        }
        guard !candidates.isEmpty else { throw Stop.unavailable("application_unavailable") }
        let verified: [(application: NSRunningApplication, requirement: SecRequirement, chrome: Bool)] =
            try candidates.compactMap { app, identity in
                var parsedRequirement: SecRequirement?
                let rule = "anchor apple generic and identifier \"" + identity.0 + "\" and certificate leaf[subject.OU] = \"" + identity.1 + "\""
                guard SecRequirementCreateWithString(rule as CFString, SecCSFlags(), &parsedRequirement) == errSecSuccess,
                      let requirement = parsedRequirement else { throw Stop.failed("adapter_error") }
                // A running browser can fail dynamic signature validation after an
                // on-disk update. Exclude it before creating any AX reference.
                // It must neither receive values nor veto discovery in another
                // verified browser. Every verified process still participates in
                // the same unique-document check.
                guard Session.trust(app, requirement) else { return nil }
                return (app, requirement, identity.0 == "com.google.Chrome")
            }
        // With no verified process keep the signature rejection terminal,
        // even for plans that ordinarily allow an isolated Chrome fallback.
        guard !verified.isEmpty else { throw Stop.failed("adapter_error") }
        return verified
    }
    init(_ request: Request, selectingTab: () -> Void) throws {
        lease = try NativeLease()
        try requireAccessibility()
        let identities = try Session.applicationIdentities(request.clientFamily)
        guard let steps = request.steps, !steps.isEmpty, steps.count <= 10,
              steps.allSatisfy({ !$0.fields.isEmpty && $0.fields.count <= 50 }) else { throw Stop.failed("adapter_error") }
        self.steps = steps
        let applications = try Session.verifiedApplications(NSWorkspace.shared.runningApplications, identities: identities)
        var verified: [(application: NSRunningApplication, ax: AXUIElement, requirement: SecRequirement, chrome: Bool)] = []
        for (app, requirement, chrome) in applications {
            let ax = AXUIElementCreateApplication(app.processIdentifier)
            // Первый запрос может запускать дерево доступности Chromium.
            // Даём ему столько же времени, сколько отведено на обход дерева.
            AXUIElementSetMessagingTimeout(ax, 30)
            if chrome {
                // Chrome lazily initializes native accessibility on AXRole
                // reads of its application. Request that before enumerating
                // windows. AXManualAccessibility is specific to Electron.
                _ = text(ax, kAXRoleAttribute)
            } else {
                // This Electron switch exposes the tree after the OS has
                // already confirmed Accessibility permission for this helper.
                AXUIElementSetAttributeValue(ax, "AXManualAccessibility" as CFString, kCFBooleanTrue)
            }
            verified.append((app, ax, requirement, chrome))
        }
        var recovered: ChromeTab?
        var previousTab: ChromeTab.Descriptor?
        let (selected, documentRoot) = try Session.selectDocument(verified.map { ($0.ax, $0.chrome) },
            step: steps[0], needsPress: steps.contains { $0.activationId != nil || $0.submitId != nil }) {
            // Complete the search before changing any window. A second
            // matching profile/process is as ambiguous as two tabs together.
            var candidate: (Int, ChromeTab)?
            for (index, source) in verified.enumerated() where source.chrome {
                guard !source.application.isTerminated, Session.trust(source.application, source.requirement)
                    else { throw Stop.failed("tab_selection_failed") }
                if let tab = try ChromeTab.find(in: source.application.processIdentifier, step: steps[0]) {
                    guard candidate == nil else { throw Stop.ambiguous(.tab) }
                    candidate = (index, tab)
                }
            }
            guard let (index, tab) = candidate, try !tab.isSelected() else { return nil }
            let source = verified[index]
            guard !source.application.isTerminated, Session.trust(source.application, source.requirement)
                else { throw Stop.failed("tab_selection_failed") }
            let observer = ChromeWindowObserver(source.application.processIdentifier, source.ax)
            selectingTab()
            previousTab = try tab.select(steps[0])
            recovered = tab
            return (index, { observer.windows() })
        }
        selectedTab = recovered
        let source = verified[selected]
        if let selectedTab, try !selectedTab.isSelected() { throw Stop.failed("tab_selection_failed") }
        (application, appElement, rootDocument, requirement) = (source.application, source.ax, documentRoot, source.requirement)
        guard let window = elementAttribute(rootDocument, kAXWindowAttribute) else { throw Stop.failed("adapter_error") }
        self.window = window
        // Pin the native view containing this single document, not the entire
        // app window. A later step must not jump to a different browser tab.
        guard let container = elementAttribute(rootDocument, kAXParentAttribute),
              try Session.documents(container).count == 1 else { throw Stop.unavailable("accessibility_unavailable") }
        self.container = container
        (document, frameDocuments) = try Session.preparedDocument(rootDocument, steps[0])
        do {
            (targets, button) = try Session.preparedControls(document, steps[0])
        } catch Stop.ambiguous(.field) {
            // A row-only probe can legitimately require a new centers plan.
            // On another Space Chrome reports the window only at a change
            // of tab. Undo our temporary selection on this read-only refusal
            // so the next explicit plan can observe it again. Never roll back
            // a page action, override a newer selection or retry a failed set.
            if let recovered, let previousTab, steps.count == 1, steps[0].activationId == nil,
               steps[0].fields.contains(where: { $0.controls != nil && $0.controls?.points == nil }),
               !application.isTerminated, Session.trust(application, requirement) {
                try? recovered.restore(previousTab, ifUnchanged: steps[0])
            }
            throw Stop.ambiguous(.field)
        }
        try checkDocument(steps[0])
    }
    var applicationKind: String { application.bundleIdentifier == "com.google.Chrome" ? "chrome" : "client" }
    func checkDocument(_ step: Step) throws {
        guard !application.isTerminated, Session.trust(application, requirement),
              belongs(container, to: window), belongs(rootDocument, to: container),
              matches(documentURL(rootDocument), step) else { throw Stop.failed("target_url_changed") }
        // Chrome can retain an old AX tree briefly when the user switches
        // away. Recheck the selected ID before consume and each write. Losing
        // it terminates the operation, including a partially written row.
        if let selectedTab, try !selectedTab.isSelected() { throw Stop.failed("target_url_changed") }
        try Session.checkBoundDocument(rootDocument, document, frameDocuments, step)
    }
    func fill(_ values: [String: String]) throws {
        guard !used else { throw Stop.failed("adapter_error") }
        used = true
        let keys = steps.flatMap { $0.fields.map { $0.fieldKey } }
        guard keys.count == Set(keys).count, Set(values.keys) == Set(keys) else { throw Stop.failed("adapter_error") }
        for (index, step) in steps.enumerated() {
            if index > 0 {
                let deadline = Date().addingTimeInterval(45)
                var found: AXUIElement?
                while Date() < deadline {
                    let docs = try Session.documents(container)
                    if docs.count > 1 { throw Stop.ambiguous(.tab) }
                    if let next = docs.first {
                        if !matches(documentURL(next), step) && !matches(documentURL(next), steps[index - 1]) {
                            throw Stop.failed("target_url_changed")
                        }
                        if matches(documentURL(next), step) {
                            do {
                                let (leaf, path) = try Session.preparedDocument(next, step)
                                let prepared = try Session.preparedControls(leaf, step)
                                found = next
                                rootDocument = next
                                document = leaf
                                frameDocuments = path
                                targets = prepared.0
                                button = prepared.1
                                break
                            } catch Stop.failed("field_not_found") {
                                // Same-document/SPA transitions can expose the
                                // destination URL before its fields are ready.
                            }
                        }
                    }
                    Thread.sleep(forTimeInterval: 0.1)
                }
                guard let next = found else { throw Stop.failed("timeout") }
                rootDocument = next
            }
            try checkDocument(step)
            let (current, currentButton) = try Session.controls(document, step)
            guard zip(targets, current).allSatisfy({ CFEqual($0.0, $0.1) }),
                  targets.count == current.count,
                  (button == nil && currentButton == nil) || (button != nil && currentButton != nil && CFEqual(button!, currentButton!))
            else { throw Stop.failed("field_write_failed") }
            // Expand the single granted string only here. Check the whole
            // plan before the first setter to avoid partial entry on mismatch.
            let parts = try step.fields.flatMap { field -> [(Field, String)] in
                guard let value = values[field.fieldKey] else { throw Stop.failed("field_write_failed") }
                guard let count = field.controls?.count, count > 1 else { return [(field, value)] }
                guard value.utf8.count == count, value.utf8.allSatisfy({ (48...57).contains($0) })
                    else { throw Stop.failed("field_write_failed") }
                return value.map { (field, String($0)) }
            }
            guard parts.count == targets.count else { throw Stop.failed("field_write_failed") }
            for ((field, value), target) in zip(parts, targets) {
                try checkDocument(step)
                let (fresh, _) = try Session.controls(document, step)
                guard zip(fresh, targets).allSatisfy({ CFEqual($0.0, $0.1) }), fresh.count == targets.count else {
                    throw Stop.failed("field_write_failed")
                }
                // controls() just re-resolved the complete ordered row and
                // verified native object identity, independently of focus.
                guard belongs(target, to: document), field.controls != nil || matchesField(target, field)
                    else { throw Stop.failed("field_write_failed") }
                // Chromium's AX kSetValue dispatches input/change events. It
                // writes the bound element directly even if focus moves.
                guard AXUIElementSetAttributeValue(target, kAXValueAttribute as CFString, value as CFString) == .success else {
                    throw Stop.failed("field_write_failed")
                }
            }
            if let button = button {
                try checkDocument(step)
                let (_, freshButton) = try Session.controls(document, step)
                guard freshButton != nil, CFEqual(button, freshButton!), belongs(button, to: document),
                      AXUIElementPerformAction(button, kAXPressAction as CFString) == .success else {
                    throw Stop.failed("field_write_failed")
                }
            }
        }
        withExtendedLifetime(lease) {}
    }
}

// On a different macOS Space the application can report an empty AXWindows
// list, even when Chrome successfully selected the requested tab. Changes
// to the window title or address bar (tabs may share a title) supply the same
// handle without raising it. Never read the title or value. This is only an
// additional traversal root, subject to the normal full-document checks.
final class ChromeWindowObserver {
    private var observer: AXObserver?
    private var roots: [AXUIElement] = []
    private let pid: pid_t

    init(_ pid: pid_t, _ application: AXUIElement) {
        self.pid = pid
        let callback: AXObserverCallback = { _, element, _, context in
            guard let context else { return }
            let owner = Unmanaged<ChromeWindowObserver>.fromOpaque(context).takeUnretainedValue()
            let window = text(element, kAXRoleAttribute) == kAXWindowRole
                ? element : elementAttribute(element, kAXWindowAttribute)
            var source: pid_t = 0
            guard let window, AXUIElementGetPid(window, &source) == .success, source == owner.pid,
                  !owner.roots.contains(where: { CFEqual($0, window) }) else { return }
            owner.roots.append(window)
        }
        guard AXObserverCreate(pid, callback, &observer) == .success, let observer else { return }
        for notification in [kAXTitleChangedNotification, kAXValueChangedNotification] {
            _ = AXObserverAddNotification(observer, application, notification as CFString,
                                          Unmanaged.passUnretained(self).toOpaque())
        }
        CFRunLoopAddSource(CFRunLoopGetCurrent(), AXObserverGetRunLoopSource(observer), .defaultMode)
    }
    func windows() -> [AXUIElement] {
        // Drain notifications on this helper's own thread only, and stop
        // listening as soon as discovery returns or throws.
        CFRunLoopRunInMode(.defaultMode, 0.05, false)
        return roots
    }
    deinit {
        if let observer {
            CFRunLoopRemoveSource(CFRunLoopGetCurrent(), AXObserverGetRunLoopSource(observer), .defaultMode)
        }
    }
}

// Inactive tabs in Chrome have no AXWebArea. Their AXTabButton titles
// are page-controlled and do not identify a document. Use Chrome's own
// window/tab references only, inside the helper, before requesting a secret.
// The only writable property here is the containing window's active tab.
// The application, window order, keyboard focus and page remain untouched.
struct ChromeTab {
    typealias Descriptor = NSAppleEventDescriptor
    let address: Descriptor
    let window: Descriptor
    let tab: Descriptor
    let id: String

    // Chrome's scripting dictionary uses these four-byte Apple Event codes.
    // Send typed descriptors to the verified running PID. No shell, source
    // interpolation, JavaScript, launch by bundle name or Automation prompt.
    private static func code(_ key: String) -> OSType {
        key.utf8.reduce(0) { ($0 << 8) | OSType($1) }
    }
    private static func object(_ kind: String, in parent: Descriptor, by form: String,
                               key: Descriptor) throws -> Descriptor {
        let spec = Descriptor.record()
        spec.setDescriptor(Descriptor(typeCode: code(kind)), forKeyword: code("want"))
        spec.setDescriptor(parent, forKeyword: code("from"))
        spec.setDescriptor(Descriptor(enumCode: code(form)), forKeyword: code("form"))
        spec.setDescriptor(key, forKeyword: code("seld"))
        guard let result = spec.coerce(toDescriptorType: typeObjectSpecifier) else { throw Stop.failed("adapter_error") }
        return result
    }
    private static func property(_ name: String, of objectRef: Descriptor) throws -> Descriptor {
        try object("prop", in: objectRef, by: "prop", key: Descriptor(typeCode: code(name)))
    }
    private static func event(_ address: Descriptor, _ reference: Descriptor,
                              select tab: Descriptor? = nil) throws -> Descriptor {
        let request = Descriptor(eventClass: code("core"), eventID: code(tab == nil ? "getd" : "setd"),
                                 targetDescriptor: address, returnID: -1, transactionID: 0)
        request.setParam(reference, forKeyword: code("----"))
        if let tab { request.setParam(tab, forKeyword: code("data")) }
        // Errors can include tab titles, URLs and application-supplied text.
        // Return only the closed refusal, including for a lost selection reply.
        guard let reply = try? request.sendEvent(options: [.waitForReply, .neverInteract, .dontRecord], timeout: 2),
              (reply.paramDescriptor(forKeyword: code("errn"))?.int32Value ?? 0) == 0 else {
            throw Stop.failed("tab_selection_failed")
        }
        if tab != nil { return Descriptor.null() }
        guard let value = reply.paramDescriptor(forKeyword: code("----")) else { throw Stop.failed("tab_selection_failed") }
        return value
    }

    // Read just URLs, then obtain Chrome's stable object reference for a
    // match. The positions are only a lookup hint between two reads. Even
    // if a tab is moved, the setter below never selects a tab by position.
    static func find(in pid: pid_t, step: Step) throws -> ChromeTab? {
        let address = Descriptor(processIdentifier: pid)
        guard AEDeterminePermissionToAutomateTarget(address.aeDesc, typeWildCard, typeWildCard, false) == noErr
            else { return nil }
        guard let all = Descriptor(descriptorType: typeAbsoluteOrdinal, data: Descriptor(enumCode: code("all ")).data)
            else { throw Stop.failed("adapter_error") }
        let windows = try object("cwin", in: .null(), by: "indx", key: all)
        let tabs = try object("CrTb", in: windows, by: "indx", key: all)
        let urls = try event(address, property("URL ", of: tabs))
        var position: (Int, Int)?
        for w in 0..<urls.numberOfItems {
            guard let row = urls.atIndex(w + 1) else { throw Stop.failed("tab_selection_failed") }
            for t in 0..<row.numberOfItems where matches(row.atIndex(t + 1)?.stringValue, step) {
                guard position == nil else { throw Stop.ambiguous(.tab) }
                position = (w + 1, t + 1)
            }
        }
        guard let (w, t) = position else { return nil }
        let objects = try event(address, tabs)
        guard let ref = objects.atIndex(w)?.atIndex(t),
              ref.forKeyword(code("form"))?.enumCodeValue == code("ID  "),
              let id = ref.forKeyword(code("seld"))?.stringValue, !id.isEmpty,
              let window = ref.forKeyword(code("from")),
              window.forKeyword(code("form"))?.enumCodeValue == code("ID  "),
              matches(try event(address, property("URL ", of: ref)).stringValue, step)
        else { throw Stop.failed("tab_selection_failed") }
        return ChromeTab(address: address, window: window, tab: ref, id: id)
    }

    func isSelected() throws -> Bool {
        let active = try Self.property("acTa", of: window)
        return try Self.event(address, Self.property("ID  ", of: active)).stringValue == id
    }
    func select(_ step: Step) throws -> Descriptor {
        let active = try Self.property("acTa", of: window)
        let previous = try Self.event(address, active)
        guard previous.forKeyword(Self.code("form"))?.enumCodeValue == Self.code("ID  "),
              previous.forKeyword(Self.code("seld"))?.stringValue != id else { throw Stop.failed("tab_selection_failed") }
        // Recheck after the full signed process inventory. Use acTa rather
        // than acTI so a concurrent reorder cannot redirect this operation.
        guard matches(try Self.event(address, Self.property("URL ", of: tab)).stringValue, step)
            else { throw Stop.failed("tab_selection_failed") }
        _ = try Self.event(address, active, select: tab)
        guard try isSelected() else { throw Stop.failed("tab_selection_failed") }
        return previous
    }
    func restore(_ previous: Descriptor, ifUnchanged step: Step) throws {
        guard matches(try Self.event(address, Self.property("URL ", of: tab)).stringValue, step),
              try isSelected() else { return }
        _ = try Self.event(address, Self.property("acTa", of: window), select: previous)
    }
}

func requireAccessibility() throws {
    guard AXIsProcessTrusted() else { throw Stop.unavailable("access_required") }
}

// The process responsible for a CLI child can be a desktop client or the
// terminal that launched it. It need not be the browser holding the form.
// macOS does not expose this lookup in every SDK. Resolve it opportunistically
// for the wording only: failure must never change AX trust or admit a browser.
// Keep paths, arbitrary app names and process identifiers inside the helper.
func accessibilityOwner() -> String? {
    guard let handle = dlopen(nil, RTLD_LAZY) else { return nil }
    defer { dlclose(handle) }
    guard let symbol = dlsym(handle, "responsibility_get_pid_responsible_for_pid") else { return nil }
    let responsiblePID = unsafeBitCast(symbol, to: (@convention(c) (pid_t) -> pid_t).self)
    guard let app = NSRunningApplication(processIdentifier: responsiblePID(getpid())) else { return nil }
    if app.bundleIdentifier == "com.apple.Terminal" {
        var requirement: SecRequirement?
        let rule = "anchor apple and identifier \"com.apple.Terminal\""
        guard SecRequirementCreateWithString(rule as CFString, SecCSFlags(), &requirement) == errSecSuccess,
              let requirement, Session.trust(app, requirement) else { return nil }
        return "terminal"
    }
    // Reuse the signed desktop identities but never suggest granting access
    // to a browser just because it is an eligible destination for a fill.
    let family: String
    switch app.bundleIdentifier {
    case "com.openai.codex": family = "codex"
    case "com.anthropic.claudefordesktop": family = "claude-code"
    default: return nil
    }
    guard (try? Session.verifiedApplications([app], identities: Session.applicationIdentities(family))) != nil
        else { return nil }
    if family == "claude-code" { return "claude" }
    // Both desktop names ship under the same signed bundle identifier.
    switch app.localizedName {
    case "ChatGPT": return "chatgpt"
    case "Codex": return "codex"
    default: return nil
    }
}

// A fixed wall-clock lifetime limits an abandoned stdin session. Unexpected
// errors are always replaced with safe reason codes, never localized OS text.
let lifetime = DispatchSource.makeTimerSource(queue: DispatchQueue.global())
lifetime.schedule(deadline: .now() + 120)
lifetime.setEventHandler { exit(1) }
lifetime.resume()
var session: Session?
var requestCount = 0
while let line = readLine(strippingNewline: true) {
    var attempted = false
    do {
        guard line.utf8.count <= 8 * 1024 * 1024, requestCount < 2 else { throw Stop.failed("adapter_error") }
        requestCount += 1
        let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
        if request.command == "check_accessibility", requestCount == 1 {
            // A standalone, non-prompting probe. No lease, window enumeration,
            // field access or prepared session. A later fill checks trust anew.
            try requireAccessibility()
            reply("granted", accessOwner: accessibilityOwner())
            break
        } else if request.command == "prepare", session == nil {
            session = try Session(request) { attempted = true }
            reply("ready", application: session?.applicationKind)
        } else if request.command == "fill", let current = session, let values = request.values {
            try current.fill(values)
            reply("succeeded")
            break
        } else { throw Stop.failed("adapter_error") }
    } catch Stop.unavailable(let reason) {
        reply("unavailable", reason, accessOwner: reason == "access_required" ? accessibilityOwner() : nil, tabSelectionAttempted: attempted)
        break
    }
      catch Stop.bounded(let diagnostic) { reply("failed", "timeout", diagnostic, tabSelectionAttempted: attempted); break }
      catch Stop.ambiguous(let target) { reply("failed", "field_ambiguous", ambiguity: target, tabSelectionAttempted: attempted); break }
      catch Stop.failed(let reason) { reply("failed", reason, tabSelectionAttempted: attempted); break }
      catch { reply("failed", "adapter_error"); break }
}
