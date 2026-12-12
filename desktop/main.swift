import AppKit
import Foundation
import UniformTypeIdentifiers
import WebKit

final class Laboratory: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    private var backend: Process?
    private var parentPipe: Pipe?
    private var window: NSWindow?
    private var browser: WKWebView?
    private var endpoint: URL?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let item = NSMenuItem()
        let applicationMenu = NSMenu()
        applicationMenu.addItem(withTitle: "退出 Y86-64 数据通路实验室", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(item)
        item.submenu = applicationMenu
        NSApplication.shared.mainMenu = menu

        guard let resources = Bundle.main.resourceURL else {
            fail("应用资源目录不存在。请从完整压缩包重新解压。")
            return
        }
        let process = Process()
        let input = Pipe()
        let output = Pipe()
        process.executableURL = resources.appendingPathComponent("runtime/bin/python3")
        // Isolated mode omits the script folder from sys.path. The service
        // module is loaded via an explicit, bundle-relative bootstrap.
        process.arguments = ["-I", "-B", "launch.py"]
        process.currentDirectoryURL = resources.appendingPathComponent("application")
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
            backend = process
            parentPipe = input
        } catch {
            fail("无法启动内置运行时。请重新解压与本机架构相符的版本。")
            return
        }
        process.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { [weak self] in
                guard let self, self.backend != nil else { return }
                self.fail("本机模拟器进程已退出。请重新打开应用。")
            }
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let ready = output.fileHandleForReading.availableData
            let line = ready.split(separator: 10).first.map { Data($0) } ?? Data()
            let payload = (try? JSONSerialization.jsonObject(with: line)) as? [String: String]
            let url = payload?["url"].flatMap { URL(string: $0) }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.backend != nil else { return }
                guard let url, url.scheme == "http", url.host == "127.0.0.1",
                      url.port != nil, url.path.count > 20 else {
                    self.fail("本机模拟器未能完成启动。")
                    return
                }
                self.show(url)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(12)) { [weak self] in
            guard let self, self.backend != nil, self.endpoint == nil else { return }
            self.fail("本机模拟器启动超时。")
        }
    }

    private func show(_ url: URL) {
        endpoint = url
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if #available(macOS 12.3, *) {
            config.preferences.isElementFullscreenEnabled = true
        }
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        view.uiDelegate = self
        let frame = NSRect(x: 0, y: 0, width: 1340, height: 900)
        let window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        self.window = window
        browser = view
        window.title = "Y86-64 数据通路实验室  v3.0"
        window.contentMinSize = NSSize(width: 780, height: 560)
        if let visible = NSScreen.main?.visibleFrame {
            window.setContentSize(NSSize(width: min(frame.width, visible.width * 0.94),
                                        height: min(frame.height, visible.height * 0.90)))
        }
        window.contentView = view
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApplication.shared.activate(ignoringOtherApps: true)
        view.load(URLRequest(url: url))
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, let endpoint,
              url.scheme == endpoint.scheme, url.host == endpoint.host, url.port == endpoint.port,
              url.path.hasPrefix(endpoint.path) else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, let window else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [UTType(filenameExtension: "yo") ?? .plainText, .plainText]
        panel.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    private func fail(_ message: String) {
        stop()
        let alert = NSAlert()
        alert.messageText = "Y86-64 数据通路实验室"
        alert.informativeText = message
        alert.runModal()
        NSApplication.shared.terminate(nil)
    }

    private func stop() {
        let process = backend
        backend = nil
        try? parentPipe?.fileHandleForWriting.close()
        parentPipe = nil
        // EOF releases the backend; SIGTERM bounds shutdown if a request is active.
        if let process, process.isRunning { process.terminate() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { stop() }
}

let app = NSApplication.shared
let laboratory = Laboratory()
app.setActivationPolicy(.regular)
app.delegate = laboratory
withExtendedLifetime(laboratory) { app.run() }
