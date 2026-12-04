import SwiftUI
import WebKit
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        CheepifyViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

extension Notification.Name {
    /// iOS terminated the web view's content process (usually memory pressure while locked).
    static let cheepifyWebReload = Notification.Name("cheepifyWebReload")
}

/// Registers Cheepify's own native plugin, which lives in the app target.
class CheepifyViewController: CAPBridgeViewController {
    private var navProxy: WebProcessWatcher?

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(CheepifySpeech())
        // Watch for the web content process being killed. Capacitor's own handler still runs
        // (it reloads the page); the reloaded page then reattaches to the native player.
        if let wv = webView, let inner = wv.navigationDelegate {
            let proxy = WebProcessWatcher(inner: inner)
            navProxy = proxy
            wv.navigationDelegate = proxy
        }
    }
}

/// Forwards every navigation callback to Capacitor's delegate and notes web process terminations.
final class WebProcessWatcher: NSObject, WKNavigationDelegate {
    private let inner: WKNavigationDelegate

    init(inner: WKNavigationDelegate) { self.inner = inner }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        CAPLog.print("Cheepify: web content process terminated; reloading and reattaching to the player")
        NotificationCenter.default.post(name: .cheepifyWebReload, object: nil)
        inner.webViewWebContentProcessDidTerminate?(webView)
    }

    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || inner.responds(to: aSelector)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        inner.responds(to: aSelector) ? inner : super.forwardingTarget(for: aSelector)
    }
}
