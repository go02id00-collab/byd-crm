import AppKit
import WebKit
import LocalAuthentication
import Security

let support = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/BYD CRM")
let dataDir = support.appendingPathComponent("Data")
let legacy = "/Users/haeyoung.lee/Documents/Codex/2026-09-21/new-chat-3/outputs/byd-crm/data"
let passwords = PasswordStore(service: "local.byd.crm.desktop.password")
func alert(_ title:String,_ text:String) {let a=NSAlert();a.messageText=title;a.informativeText=text;a.runModal()}
class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, NSWindowDelegate, WKScriptMessageHandler {
 var window:NSWindow!;var web:WKWebView!;var process:Process?;var token="";var quitting=false;var failures=0;var statusTimer:Timer?;var lastBackupError=""
 var passwordEnabled = false
 var managingPassword = false
 private let normalFrameKey = "CRMNormalWindowFrame"
 private let fullscreenKey = "CRMWindowFullscreen"
 private var normalFrame: NSRect?
 private var inFullscreen = false
 private var changingFullscreen = false
 private var fullscreenMenuItem: NSMenuItem?
 let origin="http://127.0.0.1:8765"
 func applicationDidFinishLaunching(_ note:Notification) {
  let peers=NSRunningApplication.runningApplications(withBundleIdentifier:"local.byd.crm.desktop").filter{$0.processIdentifier != getpid()}
  if let p=peers.first {p.activate(options:[]);NSApp.terminate(nil);return}
  NSApp.setActivationPolicy(.regular);NSApp.activate(ignoringOtherApps:true)
  let menu=NSMenu();let root=NSMenuItem();let appMenu=NSMenu();appMenu.addItem(withTitle:"BYD CRM 종료",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q");root.submenu=appMenu;menu.addItem(root)
  let edit=NSMenuItem(title:"편집",action:nil,keyEquivalent:"");let em=NSMenu();for (t,a,k) in [("복사","copy:","c"),("붙여넣기","paste:","v"),("잘라내기","cut:","x"),("모두 선택","selectAll:","a"),("실행 취소","undo:","z")] {em.addItem(withTitle:t,action:Selector(a),keyEquivalent:k)};edit.submenu=em;menu.addItem(edit);let dataMenu=NSMenuItem(title:"백업",action:nil,keyEquivalent:"");let dm=NSMenu()
  let choose=NSMenuItem(title:"백업 폴더 선택…",action:#selector(chooseBackupFolder),keyEquivalent:"");choose.target=self;dm.addItem(choose)
  let backupNow=NSMenuItem(title:"지금 백업",action:#selector(manualBackup),keyEquivalent:"");backupNow.target=self;dm.addItem(backupNow)
  dataMenu.submenu=dm;menu.addItem(dataMenu)
  let viewMenuItem = NSMenuItem(title: "보기", action: nil, keyEquivalent: "")
  let viewMenu = NSMenu(title: "보기")
  let fullscreen = NSMenuItem(title: "전체 화면", action: #selector(toggleFullscreen), keyEquivalent: "f")
  fullscreen.keyEquivalentModifierMask = [.control, .command]
  fullscreen.target = self
  viewMenu.addItem(fullscreen)
  viewMenuItem.submenu = viewMenu
  menu.addItem(viewMenuItem)
  fullscreenMenuItem = fullscreen
  NSApp.mainMenu=menu
  DispatchQueue.main.async { self.login() }
 }
 func login() {
  let saved: Data?
  do { saved = try passwords.read() }
  catch { alert("키체인 확인 실패", "macOS 키체인을 확인한 뒤 다시 실행하세요."); NSApp.terminate(nil); return }
  guard let saved = saved else { start(); return }
  passwordEnabled = true
  let (prompt, fields) = passwordPrompt("BYD CRM 잠금 해제", "고객정보를 열려면 앱 비밀번호를 입력하세요.", ["비밀번호"], primary: "열기", cancel: "종료")
  prompt.addButton(withTitle: "비밀번호 재설정")
  prompt.layout()
  switch prompt.runModal() {
  case .alertFirstButtonReturn:
   if passwords.matches(fields[0].stringValue, saved) { start(); return }
   failures += 1
   alert("비밀번호가 맞지 않습니다", "다시 입력하거나 macOS 인증으로 재설정하세요.")
   DispatchQueue.main.asyncAfter(deadline: .now() + Double(min(failures, 10))) { self.login() }
  case .alertThirdButtonReturn:
   let context = LAContext()
   context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "BYD CRM 앱 비밀번호 재설정") { ok, _ in
    DispatchQueue.main.async {
     if ok && self.editPassword("reset") { self.start() }
     else { if !ok { alert("인증하지 못했습니다", "macOS 사용자 인증을 확인하세요.") }; self.login() }
    }
   }
  default:
   NSApp.terminate(nil)
  }
 }

 func passwordPrompt(_ title: String, _ detail: String, _ labels: [String], primary: String, cancel: String = "취소") -> (NSAlert, [NSSecureTextField]) {
  let prompt = NSAlert()
  prompt.messageText = title
  prompt.informativeText = detail
  let box = NSView(frame: NSRect(x: 0, y: 0, width: 330, height: 60 * labels.count))
  let fields = labels.enumerated().map { index, label -> NSSecureTextField in
   let y = 60 * (labels.count - index - 1)
   let caption = NSTextField(labelWithString: label)
   caption.frame = NSRect(x: 0, y: y + 33, width: 330, height: 20)
   box.addSubview(caption)
   let input = NSSecureTextField(frame: NSRect(x: 0, y: y, width: 330, height: 30))
   input.placeholderString = label
   input.setAccessibilityLabel(label)
   input.font = NSFont.systemFont(ofSize: 15)
   input.isBezeled = true
   input.bezelStyle = .roundedBezel
   input.drawsBackground = true
   box.addSubview(input)
   return input
  }
  for (previous, next) in zip(fields, fields.dropFirst()) { previous.nextKeyView = next }
  prompt.accessoryView = box
  prompt.addButton(withTitle: primary)
  prompt.addButton(withTitle: cancel)
  prompt.layout()
  prompt.window.initialFirstResponder = fields.first
  return (prompt, fields)
 }

 @discardableResult
 func editPassword(_ action: String) -> Bool {
  guard !managingPassword else { return false }
  managingPassword = true
  defer { managingPassword = false }
  do {
   let saved = try passwords.read()
   let removing = action == "remove"
   let requiresCurrent = action == "change" || removing
   guard (action == "set") == (saved == nil) else { return false }
   let title = removing ? "CRM 비밀번호 해제" : (action == "change" ? "CRM 비밀번호 변경" : "CRM 비밀번호 설정")
   let labels = (requiresCurrent ? ["기존 비밀번호"] : []) + (removing ? [] : ["새 비밀번호", "새 비밀번호 확인"])
   let detail = removing ? "해제하면 다음 실행부터 앱이 바로 열립니다." : "새 비밀번호를 8자 이상으로 입력하세요."
   let (prompt, fields) = passwordPrompt(title, detail, labels, primary: removing ? "비밀번호 해제" : "저장")
   guard prompt.runModal() == .alertFirstButtonReturn else { return false }
   if requiresCurrent {
    guard let saved = saved, passwords.matches(fields[0].stringValue, saved) else {
     alert("기존 비밀번호가 맞지 않습니다", "현재 비밀번호로 다시 시도하세요."); return false
    }
   }
   if removing {
    try passwords.remove()
   } else {
    let password = fields[requiresCurrent ? 1 : 0].stringValue
    guard password.count >= 8, password == fields.last?.stringValue else {
     alert("새 비밀번호 확인", "8자 이상으로 입력하고 두 입력을 같게 맞춰 주세요."); return false
    }
    try passwords.set(password)
   }
   passwordEnabled = !removing
   if let controller = web?.configuration.userContentController {
    installPageState(in: controller)
   }
   web?.evaluateJavaScript("window.bydPasswordEnabled = \(passwordEnabled); window.dispatchEvent(new Event('byd-password-change'));")
   return true
  } catch {
   alert("비밀번호 저장 설정을 변경하지 못했습니다", "macOS 키체인 상태를 확인해 주세요.")
   return false
  }
 }

 func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
  guard message.frameInfo.isMainFrame, message.webView === web,
        web?.url?.scheme == "http", web?.url?.host == "127.0.0.1", web?.url?.port == 8765,
        let action = message.body as? String, process?.isRunning == true, !quitting else { return }
  if message.name == "bydFullscreen" && action == "toggle" {
   toggleFullscreen()
  } else if message.name == "bydPassword" && ["set", "change", "remove"].contains(action) {
   editPassword(action)
  }
 }

 func start() {
  do {
   try FileManager.default.createDirectory(at:support,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
   let resource=Bundle.main.resourceURL!;let p=Process();p.executableURL=resource.appendingPathComponent("python/bin/python3")
   p.currentDirectoryURL=resource.appendingPathComponent("crm");p.arguments=["-m","backend.desktop"]
   var bytes=[UInt8](repeating:0,count:32);guard SecRandomCopyBytes(kSecRandomDefault,32,&bytes)==errSecSuccess else{throw NSError(domain:"random",code:1)};token=Data(bytes).base64EncodedString()
   var env=ProcessInfo.processInfo.environment;env["BYD_DATA_DIR"]=dataDir.path;env["BYD_IMPORT_DIR"]=legacy;env["BYD_DESKTOP_TOKEN"]=token;env["PYTHONDONTWRITEBYTECODE"]="1";env["PYTHONHOME"]=resource.appendingPathComponent("python").path;env["PYTHONPATH"]=nil;env["SSL_CERT_FILE"]="/etc/ssl/cert.pem";p.environment=env
   let log=support.appendingPathComponent("server.log");FileManager.default.createFile(atPath:log.path,contents:nil,attributes:[.posixPermissions:0o600]);let out=try FileHandle(forWritingTo:log);p.standardOutput=out;p.standardError=out
   process=p;try p.run();waitReady(60)
  }catch{alert("CRM을 실행하지 못했습니다",error.localizedDescription);NSApp.terminate(nil)}
 }
 func waitReady(_ remaining:Int) {
  guard process?.isRunning==true else{alert("CRM 서버 시작 실패","기존 CRM 서버가 실행 중인지 확인하세요. 로그: \(support.path)/server.log");NSApp.terminate(nil);return}
  var r=URLRequest(url:URL(string:origin+"/api/health")!);r.setValue("byd_desktop="+token,forHTTPHeaderField:"Cookie");r.timeoutInterval=1
  URLSession.shared.dataTask(with:r){_,response,_ in DispatchQueue.main.async {
   if (response as? HTTPURLResponse)?.statusCode==200 && (response as? HTTPURLResponse)?.value(forHTTPHeaderField:"X-BYD-Desktop")=="1"{self.showWindow()}
   else if remaining>0{DispatchQueue.main.asyncAfter(deadline:.now()+0.5){self.waitReady(remaining-1)}}
   else{alert("CRM 시작 지연","데이터 검사 또는 기존 서버 상태를 확인하세요.");NSApp.terminate(nil)}
  }}.resume()
 }
 private func installPageState(in controller: WKUserContentController) {
  controller.removeAllUserScripts()
  controller.addUserScript(WKUserScript(
   source: "window.bydPasswordEnabled = \(passwordEnabled); window.bydFullscreen = \(inFullscreen);",
   injectionTime: .atDocumentStart, forMainFrameOnly: true))
 }

 func showWindow() {
  let config = WKWebViewConfiguration()
  config.websiteDataStore = .default()
  config.userContentController.add(self, name: "bydPassword")
  config.userContentController.add(self, name: "bydFullscreen")
  installPageState(in: config.userContentController)
  web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820), configuration: config)
  web.navigationDelegate = self
  web.uiDelegate = self
  window = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                    backing: .buffered, defer: false)
  window.title = "BYD CRM"
  window.collectionBehavior.insert(.fullScreenPrimary)
  window.contentView = web
  window.center()
  if let saved = UserDefaults.standard.string(forKey: normalFrameKey) {
   window.setFrame(visibleFrame(for: NSRectFromString(saved)), display: false)
  } else {
   _ = window.setFrameUsingName("BYD CRM Main")
   window.setFrame(visibleFrame(for: window.frame), display: false)
  }
  normalFrame = window.frame
  window.delegate = self
  window.makeKeyAndOrderFront(nil)
  statusTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in self?.checkBackup() }
  let cookie = HTTPCookie(properties: [.domain: "127.0.0.1", .path: "/", .name: "byd_desktop",
    .value: token, HTTPCookiePropertyKey("HttpOnly"): "TRUE"])!
  config.websiteDataStore.httpCookieStore.setCookie(cookie) {
   self.web.load(URLRequest(url: URL(string: self.origin)!))
   if UserDefaults.standard.bool(forKey: self.fullscreenKey) { self.toggleFullscreen() }
  }
 }

 private func visibleFrame(for requested: NSRect) -> NSRect {
  let frame = requested.width > 0 && requested.height > 0 ? requested : window.frame
  let screens = NSScreen.screens
  func visibleArea(on screen: NSScreen) -> CGFloat {
   let intersection = frame.intersection(screen.visibleFrame)
   return intersection.isNull ? 0 : intersection.width * intersection.height
  }
  let best = screens.max { visibleArea(on: $0) < visibleArea(on: $1) }
  guard let screen = best.flatMap({ visibleArea(on: $0) > 0 ? $0 : nil }) ?? NSScreen.main ?? screens.first else { return frame }
  let bounds = screen.visibleFrame
  let width = min(max(frame.width, 480), bounds.width)
  let height = min(max(frame.height, 360), bounds.height)
  return NSRect(x: min(max(frame.minX, bounds.minX), bounds.maxX - width),
                y: min(max(frame.minY, bounds.minY), bounds.maxY - height),
                width: width, height: height)
 }

 private func saveNormalFrame() {
  guard let window, !inFullscreen, !changingFullscreen, !window.isMiniaturized else { return }
  normalFrame = window.frame
  UserDefaults.standard.set(NSStringFromRect(window.frame), forKey: normalFrameKey)
 }

 @objc func toggleFullscreen() {
  guard let window, !changingFullscreen, !window.isMiniaturized, !quitting else { return }
  window.toggleFullScreen(nil)
 }

 func windowDidMove(_ notification: Notification) { saveNormalFrame() }
 func windowDidResize(_ notification: Notification) { saveNormalFrame() }

 func windowWillEnterFullScreen(_ notification: Notification) {
  // Keep the last ordinary frame even when AppKit starts moving the window.
  changingFullscreen = true
  if let normalFrame { UserDefaults.standard.set(NSStringFromRect(normalFrame), forKey: normalFrameKey) }
 }
 func windowWillExitFullScreen(_ notification: Notification) { changingFullscreen = true }
 func windowDidEnterFullScreen(_ notification: Notification) { finishFullscreenChange(true) }
 func windowDidExitFullScreen(_ notification: Notification) {
  if let normalFrame { window.setFrame(visibleFrame(for: normalFrame), display: true) }
  finishFullscreenChange(false)
  saveNormalFrame()
 }
 func windowDidFailToEnterFullScreen(_ window: NSWindow) { finishFullscreenChange(false) }
 func windowDidFailToExitFullScreen(_ window: NSWindow) { finishFullscreenChange(true) }

 private func finishFullscreenChange(_ fullscreen: Bool) {
  inFullscreen = fullscreen
  changingFullscreen = false
  UserDefaults.standard.set(fullscreen, forKey: fullscreenKey)
  fullscreenMenuItem?.title = fullscreen ? "전체 화면 해제" : "전체 화면"
  installPageState(in: web.configuration.userContentController)
  web.evaluateJavaScript("window.bydFullscreen = \(fullscreen); window.dispatchEvent(new Event('byd-fullscreen-change'));")
 }
 func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{false}
 func windowShouldClose(_ sender:NSWindow)->Bool { NSApp.terminate(nil);return false }
 func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
  if process?.isRunning != true{return .terminateNow}
  if quitting{return .terminateLater}
  quitting=true
  if web != nil {
   web.callAsyncJavaScript("const s=await import('/sync.js');await s.sync();return s.queue.length+s.attachments.length",arguments:[:],in:nil,in:.page){result in
    switch result {
    case .success(let value):
     if let n=value as? Int,n>0,!self.confirmPending("저장 대기 입력 \(n)건은 앱에 보관됩니다."){return}
    case .failure(_):
     if !self.confirmPending("저장 상태를 확인하지 못했습니다. 입력한 내용이 있다면 화면으로 돌아가 확인해 주세요."){return}
    }
    self.stop()
   }
  }else{stop()}
  return .terminateLater
 }
 func confirmPending(_ message:String)->Bool {
  let a=NSAlert();a.messageText="종료 전 저장 확인";a.informativeText=message;a.addButton(withTitle:"돌아가기");a.addButton(withTitle:"보관 후 종료")
  if a.runModal() == .alertFirstButtonReturn{quitting=false;NSApp.reply(toApplicationShouldTerminate:false);return false};return true
 }
 func request(_ path:String,_ body:[String:Any]?,_ done:@escaping([String:Any]?,String?)->Void) {
  guard process?.isRunning==true,!token.isEmpty else{done(nil,"먼저 앱 잠금을 해제하세요.");return}
  var r=URLRequest(url:URL(string:origin+path)!);r.setValue("byd_desktop="+token,forHTTPHeaderField:"Cookie");r.timeoutInterval=60
  if let body=body{r.httpMethod="POST";r.setValue("1",forHTTPHeaderField:"X-BYD-Request");r.setValue("application/json",forHTTPHeaderField:"Content-Type");r.httpBody=try? JSONSerialization.data(withJSONObject:body)}
  URLSession.shared.dataTask(with:r){data,response,error in
   let obj=data.flatMap{try? JSONSerialization.jsonObject(with:$0)} as? [String:Any]
   DispatchQueue.main.async{done(obj,(response as? HTTPURLResponse)?.statusCode==200 ? nil:(obj?["error"] as? String ?? error?.localizedDescription ?? "요청에 실패했습니다."))}
  }.resume()
 }
 func checkBackup(){request("/api/desktop-status",nil){obj,_ in
  let message=(obj?["backup"] as? [String:Any])?["error"] as? String ?? ""
  if !message.isEmpty && message != self.lastBackupError {alert("자동 백업 확인 필요",message)};self.lastBackupError=message
 }}
 @objc func manualBackup(){request("/api/backup",[:]){obj,error in alert(error == nil ? "백업 완료":"백업 실패",error ?? (obj?["path"] as? String ?? "백업을 저장했습니다."))}}
 @objc func chooseBackupFolder(){
  guard process?.isRunning==true else{alert("잠금 해제 필요","먼저 앱 비밀번호를 입력하세요.");return}
  let panel=NSOpenPanel();panel.canChooseDirectories=true;panel.canChooseFiles=false;panel.canCreateDirectories=true;panel.allowsMultipleSelection=false;panel.prompt="백업 위치 선택"
  panel.begin{result in guard result == .OK,let url=panel.url else{return}
   self.request("/api/settings",["backup_path":url.path]){_,error in
    if let error=error{alert("설정 실패",error)}else{alert("백업 위치 저장",url.path);self.web?.reload()}
   }
  }
 }
 func stop(){guard let p=process,p.isRunning else{NSApp.reply(toApplicationShouldTerminate:true);return};p.terminationHandler={p in DispatchQueue.main.async{if p.terminationStatus != 0{alert("종료 백업 확인 필요","백업 실패 가능성이 있습니다. 고객 데이터는 로컬 DB에 보존됩니다. server.log를 확인하세요.")};NSApp.reply(toApplicationShouldTerminate:true)}};p.terminate()}
 func webView(_ w:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
  guard let u=action.request.url else{decisionHandler(.cancel);return}
  if u.scheme=="blob" || (u.host=="127.0.0.1" && u.port==8765){decisionHandler(action.shouldPerformDownload ? .download:.allow);return}
  if ["https","mailto","tel","sms","chattingplus"].contains(u.scheme ?? ""){NSWorkspace.shared.open(u)};decisionHandler(.cancel)
 }
 func webView(_ w:WKWebView,decidePolicyFor response:WKNavigationResponse,decisionHandler:@escaping(WKNavigationResponsePolicy)->Void){let h=(response.response as? HTTPURLResponse)?.value(forHTTPHeaderField:"Content-Disposition") ?? "";decisionHandler(h.contains("attachment") || !response.canShowMIMEType ? .download:.allow)}
 func webView(_ w:WKWebView,navigationAction:WKNavigationAction,didBecome download:WKDownload){download.delegate=self}
 func webView(_ w:WKWebView,navigationResponse:WKNavigationResponse,didBecome download:WKDownload){download.delegate=self}
 func download(_ download:WKDownload,decideDestinationUsing response:URLResponse,suggestedFilename:String,completionHandler:@escaping(URL?)->Void){let panel=NSSavePanel();panel.nameFieldStringValue=suggestedFilename;panel.directoryURL=FileManager.default.urls(for:.downloadsDirectory,in:.userDomainMask).first;panel.begin{r in completionHandler(r == .OK ? panel.url:nil)}}
 func download(_ download:WKDownload,didFailWithError error:Error,resumeData:Data?){if (error as NSError).code != NSURLErrorCancelled{alert("파일 저장 실패",error.localizedDescription)}}
 func webView(_ w:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping([URL]?)->Void){let panel=NSOpenPanel();panel.allowsMultipleSelection=parameters.allowsMultipleSelection;panel.canChooseDirectories=parameters.allowsDirectories;panel.begin{r in completionHandler(r == .OK ? panel.urls:nil)}}
 func webView(_ w:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for action:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView?{if let u=action.request.url{if u.host=="127.0.0.1"{w.load(action.request)}else{NSWorkspace.shared.open(u)}};return nil}
}
let app=NSApplication.shared
let delegate=App();app.delegate=delegate;app.run()
