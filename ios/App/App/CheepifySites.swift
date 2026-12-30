import UIKit
import WebKit
import Capacitor

/// Haptics, and reading articles with the person's own sign-ins: a small browser to sign in with
/// (or to add a page from), and an unseen page load that uses the same sign-in. Cookies stay in
/// this app's web storage on the phone; Cheepify never sees or stores a password.
extension CheepifySpeech {
    /// { style: selection | soft | light | medium | rigid | heavy | success | warning | error, strength: 0...1 }
    /// `prepare` wakes the motor when a finger lands, so the tap that follows is felt without a delay.
    @objc func haptic(_ call: CAPPluginCall) {
        let style = call.getString("style") ?? "light", strength = CGFloat(call.getDouble("strength") ?? 1)
        DispatchQueue.main.async {
            switch style {
            case "selection": Haptics.selection.selectionChanged(); Haptics.selection.prepare()
            case "prepare": Haptics.selection.prepare(); Haptics.soft.prepare(); Haptics.light.prepare(); Haptics.medium.prepare()
            case "soft": Haptics.soft.impactOccurred(intensity: strength)
            case "medium": Haptics.medium.impactOccurred(intensity: strength)
            case "rigid": Haptics.rigid.impactOccurred(intensity: strength)
            case "heavy": Haptics.heavy.impactOccurred(intensity: strength)
            case "success": Haptics.notice.notificationOccurred(.success)
            case "warning": Haptics.notice.notificationOccurred(.warning)
            case "error": Haptics.notice.notificationOccurred(.error)
            default: Haptics.light.impactOccurred(intensity: strength)
            }
            call.resolve()
        }
    }

    /// { url, title } -> { html, url, added }: shows the site. `added` is true when the person
    /// tapped Add to readings, with the page as they see it.
    @objc func openSite(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let url = URL(string: s), url.scheme == "https" else { call.reject("That isn't a web address."); return }
        let title = call.getString("title") ?? url.host ?? ""
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController, host.presentedViewController == nil else { call.reject("Something else is open."); return }
            let site = SiteBrowser(start: url, name: title) { html, final in
                call.resolve(["added": html != nil, "html": html ?? "", "url": final])
            }
            let nav = UINavigationController(rootViewController: site)
            nav.presentationController?.delegate = site
            host.present(nav, animated: true)
        }
    }

    /// { url } -> { html, url }: loads the page out of sight with the person's sign-ins.
    @objc func loadSignedIn(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let url = URL(string: s), url.scheme == "https" else { call.reject("That isn't a web address."); return }
        DispatchQueue.main.async {
            guard let view = self.bridge?.viewController?.view else { call.reject("Couldn't load the page."); return }
            PageLoader.load(url, in: view) { html, final in
                if let html = html { call.resolve(["html": html, "url": final]) } else { call.reject("Couldn't load the page.") }
            }
        }
    }

    /// Signs out of every site: clears the browser's data for the given sites.
    @objc func forgetSite(_ call: CAPPluginCall) {
        let site = (call.getString("site") ?? "").lowercased()
        guard !site.isEmpty else { call.resolve(); return }
        DispatchQueue.main.async {
            let store = WKWebsiteDataStore.default(), types = WKWebsiteDataStore.allWebsiteDataTypes()
            store.fetchDataRecords(ofTypes: types) { records in
                let mine = records.filter { let n = $0.displayName.lowercased(); return n == site || n.hasSuffix("." + site) || site.hasSuffix("." + n) }
                store.removeData(ofTypes: types, for: mine) { call.resolve() }
            }
        }
    }
}

private enum Haptics {
    static let selection = UISelectionFeedbackGenerator()
    static let light = UIImpactFeedbackGenerator(style: .light)
    static let soft = UIImpactFeedbackGenerator(style: .soft)
    static let rigid = UIImpactFeedbackGenerator(style: .rigid)
    static let heavy = UIImpactFeedbackGenerator(style: .heavy)
    static let medium = UIImpactFeedbackGenerator(style: .medium)
    static let notice = UINotificationFeedbackGenerator()
}

private func siteConfiguration() -> WKWebViewConfiguration {
    let c = WKWebViewConfiguration()
    c.websiteDataStore = .default()
    c.allowsInlineMediaPlayback = true
    c.mediaTypesRequiringUserActionForPlayback = .all   // never play over the reading
    return c
}
private func webOnly(_ url: URL?) -> Bool { ["http", "https", "about", "blob", "data"].contains(url?.scheme?.lowercased() ?? "") }

final class SiteBrowser: UIViewController, WKNavigationDelegate, WKUIDelegate, UIAdaptivePresentationControllerDelegate {
    private let start: URL
    private let web = WKWebView(frame: .zero, configuration: siteConfiguration())
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var done: ((String?, String) -> Void)?

    init(start: URL, name: String, done: @escaping (String?, String) -> Void) {
        self.start = start
        self.done = done
        super.init(nibName: nil, bundle: nil)
        title = name
    }
    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor), web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(close))
        navigationItem.rightBarButtonItems = [UIBarButtonItem(title: "Add to readings", style: .plain, target: self, action: #selector(add)), UIBarButtonItem(customView: spinner)]
        web.load(URLRequest(url: start))
    }

    private func finish(_ html: String?) {
        guard let d = done else { return }
        done = nil
        d(html, web.url?.absoluteString ?? start.absoluteString)
    }
    @objc private func close() { dismiss(animated: true) { self.finish(nil) } }
    @objc private func add() {
        web.evaluateJavaScript("document.documentElement.outerHTML") { result, _ in
            let html = result as? String
            self.dismiss(animated: true) { self.finish(html) }
        }
    }
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { finish(nil) }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { spinner.startAnimating() }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { spinner.stopAnimating() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { spinner.stopAnimating() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { spinner.stopAnimating() }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(webOnly(action.request.url) ? .allow : .cancel)
    }
    /// Links and sign-in steps that ask for a new window open in this one.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if webOnly(action.request.url) { webView.load(action.request) }
        return nil
    }
}

/// Loads one page behind the app and hands back its HTML once the text stops growing.
final class PageLoader: NSObject, WKNavigationDelegate {
    private static var active: [PageLoader] = []
    private let web: WKWebView
    private let start: URL
    private var done: ((String?, String) -> Void)?
    private var last = -1, still = 0, polls = 0, polling = false

    static func load(_ url: URL, in view: UIView, done: @escaping (String?, String) -> Void) {
        let l = PageLoader(url, done)
        active.append(l)
        // In the window, or iOS suspends its scripts; tall, so the whole article loads.
        l.web.isUserInteractionEnabled = false
        l.web.accessibilityElementsHidden = true
        view.insertSubview(l.web, at: 0)
        l.web.load(URLRequest(url: url, timeoutInterval: 20))
        DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak l] in l?.grab() }
    }

    private init(_ url: URL, _ done: @escaping (String?, String) -> Void) {
        start = url
        self.done = done
        web = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 2400), configuration: siteConfiguration())
        web.alpha = 0.01
        super.init()
        web.navigationDelegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { if !polling { polling = true; poll() } }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { if (error as NSError).code != NSURLErrorCancelled { finish(nil) } }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { if (error as NSError).code != NSURLErrorCancelled { finish(nil) } }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(nil) }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(webOnly(action.request.url) ? .allow : .cancel)
    }

    private func poll() {
        guard done != nil else { return }
        web.evaluateJavaScript("document.body ? document.body.innerText.length : 0") { [weak self] result, _ in
            guard let self = self, self.done != nil else { return }
            let n = (result as? NSNumber)?.intValue ?? 0
            self.still = n == self.last ? self.still + 1 : 0
            self.last = n; self.polls += 1
            if (self.still >= 3 && self.polls >= 5) || self.polls > 20 { self.grab(); return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in self?.poll() }
        }
    }
    private func grab() {
        guard done != nil else { return }
        web.evaluateJavaScript("document.documentElement.outerHTML") { [weak self] result, _ in self?.finish(result as? String) }
    }
    private func finish(_ html: String?) {
        guard let d = done else { return }
        done = nil
        let final = web.url?.absoluteString ?? start.absoluteString
        web.stopLoading(); web.navigationDelegate = nil; web.removeFromSuperview()
        Self.active.removeAll { $0 === self }
        d(html, final)
    }
}
