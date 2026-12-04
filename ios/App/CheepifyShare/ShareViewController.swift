import UIKit
import UniformTypeIdentifiers

/// "Cheepify" in the share sheet. Takes a web page, text or a document, drops it in the App Group
/// inbox, and says so. Cheepify imports it (and opens it) the next time it's opened or comes forward.
final class ShareViewController: UIViewController {
    private let label = UILabel()
    private let detail = UILabel()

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
        let r = await ShareIntake.take(items)
        await MainActor.run {
            if r.added > 0 {
                label.text = r.added == 1 ? "Added to Cheepify" : "Added \(r.added) to Cheepify"
                detail.text = "Open Cheepify to start reading."
            } else {
                label.text = "Couldn't add that"
                detail.text = r.failure ?? ShareIntake.IntakeError.unsupported.errorDescription
            }
        }
        try? await Task.sleep(nanoseconds: r.added > 0 ? 1_100_000_000 : 2_500_000_000)
        await MainActor.run { extensionContext?.completeRequest(returningItems: nil) }
    }
}
