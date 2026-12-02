import UIKit
import UniformTypeIdentifiers

/// "Cheepify" in the share sheet. Takes a web page, text or a document, drops it in the App Group
/// inbox, and says so. Cheepify imports it (and opens it) the next time it's opened or comes forward.
final class ShareViewController: UIViewController {
    private let label = UILabel()
    private let detail = UILabel()

    private static let fileTypes: [UTType] = [
        .pdf, UTType("org.idpf.epub-container") ?? .data,
        UTType("org.openxmlformats.wordprocessingml.document") ?? .data,
        .html, .plainText,
    ]

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.black.withAlphaComponent(0.35)
        let card = UIView()
        card.backgroundColor = .systemBackground
        card.layer.cornerRadius = 18
        card.translatesAutoresizingMaskIntoConstraints = false
        label.font = .preferredFont(forTextStyle: .headline)
        label.text = "Adding to Cheepify…"
        label.textAlignment = .center
        detail.font = .preferredFont(forTextStyle: .subheadline)
        detail.textColor = .secondaryLabel
        detail.numberOfLines = 0
        detail.textAlignment = .center
        let stack = UIStackView(arrangedSubviews: [label, detail])
        stack.axis = .vertical
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)
        view.addSubview(card)
        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            card.widthAnchor.constraint(equalToConstant: 280),
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 22),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -22),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 18),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -18),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { await handle() }
    }

    private func handle() async {
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        var added = 0
        var failure: String?
        for item in items {
            let title = item.attributedTitle?.string ?? item.attributedContentText?.string
            let providers = item.attachments ?? []
            // A web page (Safari and most apps share a URL, sometimes with text too).
            if let p = providers.first(where: { $0.registeredTypeIdentifiers.contains(UTType.url.identifier) }),
               let url = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
                if url.isFileURL {
                    do { try add(file: url, title: title); added += 1 } catch { failure = error.localizedDescription }
                } else {
                    do {
                        try CheepifyInbox.add(.init(kind: "url", url: url.absoluteString, title: title, time: Date().timeIntervalSince1970))
                        added += 1
                    } catch { failure = error.localizedDescription }
                }
                continue
            }
            for p in providers {
                // Documents
                if let type = Self.fileTypes.first(where: { t in p.registeredTypeIdentifiers.contains { UTType($0)?.conforms(to: t) == true } && t != .plainText }) {
                    do {
                        let url = try await loadFile(p, type: type)
                        try add(file: url, title: title)
                        added += 1
                    } catch { failure = error.localizedDescription }
                    continue
                }
                // Plain text (a selection, a note) or a .txt file
                if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    if let text = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String, !text.isEmpty {
                        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                        let isLink = trimmed.range(of: #"^https?://\S+$"#, options: .regularExpression) != nil
                        do {
                            try CheepifyInbox.add(.init(kind: isLink ? "url" : "text", url: isLink ? trimmed : nil,
                                                        text: isLink ? nil : text, title: title, time: Date().timeIntervalSince1970))
                            added += 1
                        } catch { failure = error.localizedDescription }
                    } else if let url = try? await loadFile(p, type: .plainText) {
                        do { try add(file: url, title: title); added += 1 } catch { failure = error.localizedDescription }
                    }
                }
            }
        }
        await MainActor.run {
            if added > 0 {
                label.text = "Added to Cheepify"
                detail.text = "Open Cheepify to start reading."
            } else {
                label.text = "Couldn't add that"
                detail.text = failure ?? "Cheepify takes web pages, text, PDF, EPUB, Word, HTML and text files."
            }
        }
        try? await Task.sleep(nanoseconds: added > 0 ? 1_100_000_000 : 2_500_000_000)
        await MainActor.run { extensionContext?.completeRequest(returningItems: nil) }
    }

    private func add(file url: URL, title: String?) throws {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        try CheepifyInbox.add(.init(kind: "file", title: title ?? url.deletingPathExtension().lastPathComponent, time: Date().timeIntervalSince1970), file: url)
    }

    /// Copies a file attachment somewhere it outlives the provider's callback.
    private func loadFile(_ p: NSItemProvider, type: UTType) async throws -> URL {
        try await withCheckedThrowingContinuation { cont in
            p.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
                guard let url = url else { cont.resume(throwing: error ?? CocoaError(.fileReadUnknown)); return }
                let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                do {
                    try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
                    var name = (p.suggestedName?.isEmpty == false ? p.suggestedName! : url.lastPathComponent).replacingOccurrences(of: "/", with: "-")
                    let ext = type.preferredFilenameExtension ?? url.pathExtension
                    if (name as NSString).pathExtension.isEmpty && !ext.isEmpty { name += "." + ext }
                    let dest = tmp.appendingPathComponent(name)
                    try FileManager.default.copyItem(at: url, to: dest)
                    cont.resume(returning: dest)
                } catch { cont.resume(throwing: error) }
            }
        }
    }
}
