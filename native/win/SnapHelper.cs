// The small Windows helper that comes with Screen Snap. It is a program without a console, so nothing it does can ever show a terminal
// window (the app used to start PowerShell for these two jobs, and Windows shows its window for an instant before it can be hidden).
// Compiled while packaging (scripts/before-pack.cjs) with the C# compiler that is part of Windows, so it is written in C# 5.
//
//   snap-helper displays
//       Prints the monitors the way FFmpeg's ddagrab numbers them (adapter, output), with each one's place on the desktop, as JSON.
//
//   snap-helper update --installer <exe> --app <exe> --pid <n> --version <x.y.z> --work <folder> --open <1|0> [--limit <seconds>]
//       Sees one update through from beginning to end: waits until the app has closed, runs the installer, checks that the new version is
//       really there, opens it, and goes away once its window is on the screen. Every wait has an end, so it can't be left hanging; if the
//       installer fails it says so and opens the version that was there. Exit code 0 = updated, 1 = not, 2 = another one is at work.
//       In the work folder: "lock" is held while the program files are being replaced (a copy of the app that is started meanwhile sees
//       it, leaves a file called "open-after" and closes again), and "update.log" says what happened.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Program {
  [STAThread]
  static int Main(string[] args) {
    try {
      if (args.Length > 0 && args[0] == "displays") { Console.Out.Write(Displays.List()); return 0; }
      if (args.Length > 0 && args[0] == "update") return new Update(args).Run();
    } catch (Exception e) { try { Console.Error.Write(e.ToString()); } catch { } }
    return 1;
  }
}

// ---------- displays ----------

// FFmpeg's ddagrab addresses monitors by (adapter, output) index, which Electron doesn't expose. This goes through DXGI in the same order
// FFmpeg does and reports each output's rectangle on the desktop, so it can be matched to an Electron display.
static class Displays {
  [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr factory);

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct OutputDesc {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    public int Left, Top, Right, Bottom;
    public int AttachedToDesktop;
    public int Rotation;
    public IntPtr Monitor;
  }

  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int EnumFn(IntPtr self, uint index, out IntPtr result);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int DescFn(IntPtr self, out OutputDesc desc);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate uint ReleaseFn(IntPtr self);

  static T Slot<T>(IntPtr obj, int index) where T : class {
    IntPtr fn = Marshal.ReadIntPtr(Marshal.ReadIntPtr(obj), index * IntPtr.Size);
    return (T)(object)Marshal.GetDelegateForFunctionPointer(fn, typeof(T));
  }

  public static string List() {
    Guid iid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
    IntPtr factory;
    if (CreateDXGIFactory1(ref iid, out factory) < 0) return "[]";
    StringBuilder sb = new StringBuilder("[");
    bool first = true;
    for (uint a = 0; a < 16; a++) {
      IntPtr adapter;
      if (Slot<EnumFn>(factory, 7)(factory, a, out adapter) < 0) break;
      for (uint o = 0; o < 16; o++) {
        IntPtr output;
        if (Slot<EnumFn>(adapter, 7)(adapter, o, out output) < 0) break;
        OutputDesc d;
        if (Slot<DescFn>(output, 7)(output, out d) >= 0 && d.AttachedToDesktop != 0) {
          if (!first) sb.Append(",");
          first = false;
          sb.AppendFormat("{{\"adapter\":{0},\"output\":{1},\"name\":\"{2}\",\"left\":{3},\"top\":{4},\"right\":{5},\"bottom\":{6}}}",
            a, o, d.DeviceName.Replace("\\", "\\\\"), d.Left, d.Top, d.Right, d.Bottom);
        }
        Slot<ReleaseFn>(output, 2)(output);
      }
      Slot<ReleaseFn>(adapter, 2)(adapter);
    }
    Slot<ReleaseFn>(factory, 2)(factory);
    return sb.Append("]").ToString();
  }
}

// ---------- update ----------

class Update {
  const string Title = "Updating Screen Snap";
  readonly Dictionary<string, string> opt = new Dictionary<string, string>();
  readonly string installer, app, version, work;
  readonly int pid, limit;
  readonly bool open;
  FileStream held;
  Notice notice;
  int result = 1;

  public Update(string[] args) {
    for (int i = 1; i + 1 < args.Length; i += 2) opt[args[i].TrimStart('-')] = args[i + 1];
    installer = opt["installer"];
    app = opt["app"];
    version = opt["version"];
    work = opt["work"];
    pid = int.Parse(opt["pid"]);
    open = opt["open"] == "1";
    limit = opt.ContainsKey("limit") ? int.Parse(opt["limit"]) : 240;
  }

  void Note(string text) {
    try { File.AppendAllText(Path.Combine(work, "update.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + text + Environment.NewLine); } catch { }
  }

  public int Run() {
    Directory.CreateDirectory(work);
    try {
      string old = Path.Combine(work, "update.log");
      if (File.Exists(old) && new FileInfo(old).Length > 200000) File.Delete(old);
    } catch { }
    try { held = new FileStream(Path.Combine(work, "lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
    catch (IOException) { Note("another update is at work already"); return 2; }
    try { File.Delete(OpenAfter); } catch { }
    Note("start: to " + version + ", open afterwards: " + open);

    Application.EnableVisualStyles();
    notice = new Notice(Title, app, open);
    notice.Shown += (s, e) => {
      Thread t = new Thread(() => {
        try { Work(); } catch (Exception x) { Note("error: " + x); }
        Release();
        Note("done: " + (result == 0 ? "updated" : "not updated"));
        notice.Finish();
      });
      t.IsBackground = true;
      t.Start();
    };
    Application.Run(notice);
    return result;
  }

  string OpenAfter { get { return Path.Combine(work, "open-after"); } }
  void Release() { if (held != null) { held.Dispose(); held = null; } }

  void Work() {
    WaitForExit();
    bool good = false;
    for (int attempt = 1; attempt <= 2 && !good; attempt++) {
      if (attempt > 1) Thread.Sleep(1500);
      int code = Install("--updated /S", limit);
      good = Installed();
      Note("installer, try " + attempt + ": exit " + code + ", version now " + VersionNow());
      if (code == TimedOut) break;
    }
    // half way is the one state that must not be left behind: without the program the shortcut opens nothing
    if (!good && !File.Exists(app)) {
      Note("the program is missing: running the installer with its own window");
      notice.Say("Please finish the installation in the window that opens.");
      Install("--updated", 900);
      good = Installed();
    }
    result = good ? 0 : 1;
    bool wanted = open || File.Exists(OpenAfter);
    try { File.Delete(OpenAfter); } catch { }
    Release(); // from here on the app may start
    if (!good) notice.Say(File.Exists(app) ? "The update didn’t go through, so nothing was changed. Screen Snap will try again later." : "The update didn’t go through. Please install Screen Snap again.");
    if (File.Exists(app) && wanted) OpenApp();
    if (!good) Thread.Sleep(6000); // long enough to read it
  }

  /** The app was told to close; if it hasn't after a while it is closed for it (everything is saved before it asks for the update). */
  void WaitForExit() {
    DateTime t0 = DateTime.UtcNow;
    while ((DateTime.UtcNow - t0).TotalSeconds < 20) {
      if (Running().Count == 0 && !Alive(pid)) { Note("the app has closed"); return; }
      Thread.Sleep(100);
    }
    foreach (Process p in Running()) { try { Note("closing " + p.Id + " (it was still there after 20 s)"); p.Kill(); p.WaitForExit(5000); } catch (Exception e) { Note("could not close it: " + e.Message); } }
    Thread.Sleep(500);
  }

  static bool Alive(int id) {
    if (id <= 0) return false;
    try { using (Process p = Process.GetProcessById(id)) return !p.HasExited; } catch { return false; }
  }

  /** Every process of this very copy of the app (another copy, somewhere else on the computer, is left alone). */
  List<Process> Running() {
    List<Process> found = new List<Process>();
    foreach (Process p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(app))) {
      try { if (string.Equals(p.MainModule.FileName, app, StringComparison.OrdinalIgnoreCase)) found.Add(p); } catch { }
    }
    return found;
  }

  const int TimedOut = -999;
  int Install(string args, int seconds) {
    try {
      ProcessStartInfo info = new ProcessStartInfo(installer, args);
      info.UseShellExecute = false;
      info.CreateNoWindow = true; // the installer has no console, but whatever is run here: never a terminal
      using (Process p = Process.Start(info)) {
        if (p.WaitForExit(seconds * 1000)) return p.ExitCode;
        Note("the installer did not finish in " + seconds + " s: stopping it");
        try { p.Kill(); p.WaitForExit(5000); } catch { }
        return TimedOut;
      }
    } catch (Exception e) { Note("could not run the installer: " + e.Message); return -1; }
  }

  string VersionNow() {
    try { return FileVersionInfo.GetVersionInfo(app).ProductVersion ?? ""; } catch { return ""; }
  }
  bool Installed() {
    string v = VersionNow().Trim();
    return File.Exists(app) && (v == version || v.StartsWith(version + "."));
  }

  /** Opens the app and waits for its window; if it is gone again without one, tries once more. */
  void OpenApp() {
    for (int attempt = 1; attempt <= 2; attempt++) {
      try {
        ProcessStartInfo info = new ProcessStartInfo(app, "--updated");
        info.UseShellExecute = false;
        info.WorkingDirectory = Path.GetDirectoryName(app);
        AllowSetForegroundWindow(-1); // so that the app may come to the front
        Process.Start(info).Dispose();
      } catch (Exception e) { Note("could not open the app: " + e.Message); Thread.Sleep(1500); continue; }
      DateTime t0 = DateTime.UtcNow;
      while ((DateTime.UtcNow - t0).TotalSeconds < 45) {
        Thread.Sleep(150);
        if (HasWindow()) { Note("the app's window is open"); return; }
        if ((DateTime.UtcNow - t0).TotalSeconds > 5 && Running().Count == 0) break;
      }
      Note("no window yet (try " + attempt + ")");
      if (Running().Count > 0) return; // it is there, only slow
    }
  }

  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  bool HasWindow() {
    HashSet<uint> ids = new HashSet<uint>();
    foreach (Process p in Running()) ids.Add((uint)p.Id);
    bool found = false;
    EnumWindows((h, l) => {
      uint id;
      GetWindowThreadProcessId(h, out id);
      if (ids.Contains(id) && IsWindowVisible(h) && GetWindowTextLength(h) > 0) found = true;
      return !found;
    }, IntPtr.Zero);
    return found;
  }
}

/** The small window that says what is going on. */
class Notice : Form {
  readonly Label words = new Label();
  readonly System.Windows.Forms.ProgressBar bar = new System.Windows.Forms.ProgressBar();
  readonly bool quiet;
  bool finished;

  public Notice(string title, string app, bool open) {
    quiet = !open;
    float k;
    using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) k = g.DpiX / 96f;
    Func<int, int> px = n => (int)Math.Round(n * k);
    AutoScaleMode = AutoScaleMode.None;
    Text = title;
    try { Icon = Icon.ExtractAssociatedIcon(app); } catch { }
    FormBorderStyle = FormBorderStyle.FixedSingle;
    ControlBox = false;
    MaximizeBox = MinimizeBox = false;
    ClientSize = new Size(px(400), px(112));
    BackColor = Color.FromArgb(24, 27, 33);
    TopMost = true;
    words.ForeColor = Color.White;
    words.Font = new Font("Segoe UI", 10f * 96f / 72f * k, GraphicsUnit.Pixel);
    words.SetBounds(px(20), px(16), px(360), px(50));
    words.Text = open ? "Installing the new version of Screen Snap.\nIt opens by itself in a moment." : "Installing the new version of Screen Snap.\nIt will be ready to open in a moment.";
    bar.Style = ProgressBarStyle.Marquee;
    bar.MarqueeAnimationSpeed = 25;
    bar.SetBounds(px(20), px(78), px(360), px(12));
    Controls.Add(words);
    Controls.Add(bar);
    // the person is waiting for it: in the middle. The app was closed: out of the way, in the corner.
    if (open) StartPosition = FormStartPosition.CenterScreen;
    else {
      StartPosition = FormStartPosition.Manual;
      Rectangle a = Screen.PrimaryScreen.WorkingArea;
      Location = new Point(a.Right - Width - px(16), a.Bottom - Height - px(16));
    }
  }

  protected override bool ShowWithoutActivation { get { return quiet; } }
  protected override void OnFormClosing(FormClosingEventArgs e) {
    if (!finished && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; // Alt+F4 would leave the update without anyone watching it
    base.OnFormClosing(e);
  }
  public void Say(string text) { try { BeginInvoke((Action)(() => { words.Text = text; bar.Visible = false; })); } catch { } }
  public void Finish() { try { BeginInvoke((Action)(() => { finished = true; Close(); })); } catch { Environment.Exit(1); } }
}
