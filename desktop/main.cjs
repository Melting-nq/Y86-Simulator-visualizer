const {app, BrowserWindow, dialog, session} = require("electron");
const {spawn} = require("node:child_process");
const path = require("node:path");
const readline = require("node:readline");

const name = "Y86-64 数据通路实验室";
app.setName(name);

let backend;
let window;

function stop() {
  const child = backend;
  backend = null;
  if (!child) return;
  child.stdin.end();
  if (child.exitCode === null) child.kill();
}

async function start() {
  const folder = __dirname;
  const resources = path.join(folder, "..");
  const cwd = path.join(resources, "application");
  const child = spawn(path.join(resources,"runtime","python.exe"), ["-I","-B","launch.py"], {
    cwd, windowsHide:true, stdio:["pipe","pipe","ignore"]
  });
  backend = child;
  child.stdin.on("error", () => {});
  const url = await new Promise((resolve, reject) => {
    const output = readline.createInterface({input:child.stdout});
    const deadline = setTimeout(() => reject(new Error("启动超时")), 12_000);
    child.once("error", reject);
    child.once("exit", () => { clearTimeout(deadline); reject(new Error("内置模拟器提前退出")); });
    output.once("line", (line) => {
      clearTimeout(deadline);
      try {
        const url = new URL(JSON.parse(line).url);
        if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.pathname.length < 20) {
          throw new Error("无效的本机服务地址");
        }
        resolve(url);
      } catch(error) { reject(error); }
    });
  });
  child.once("exit", () => {
    if (backend !== child) return;
    dialog.showErrorBox(name, "本机模拟器进程已退出。请重新打开应用。");
    app.quit();
  });
  const isolated = session.fromPartition("y86-local");
  const allowed = target => {
    try {
      const parsed = new URL(target);
      return parsed.origin === url.origin && parsed.pathname.startsWith(url.pathname);
    } catch { return false; }
  };
  isolated.webRequest.onBeforeRequest((details, callback) => callback({cancel:!allowed(details.url)}));
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window = new BrowserWindow({
    title:name+"  v3.0", width:1340, height:900, minWidth:780, minHeight:560, autoHideMenuBar:true,
    icon:path.join(folder,"icon.ico"), backgroundColor:"#f2f3f5",
    webPreferences:{session:isolated, contextIsolation:true, sandbox:true, nodeIntegration:false, spellcheck:false}
  });
  window.on("page-title-updated", event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({action:"deny"}));
  window.webContents.on("will-navigate", (event, url) => { if (!allowed(url)) event.preventDefault(); });
  await window.loadURL(url.href);
}

app.on("window-all-closed", () => app.quit());
app.on("before-quit", stop);
app.whenReady().then(start).catch(() => {
  dialog.showErrorBox(name, "无法启动内置模拟器。请重新解压便携版。");
  app.quit();
});
