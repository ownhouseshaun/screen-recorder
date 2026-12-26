// Watches this computer's screen for the everyday test: writes one line for every window that becomes visible (even for a few
// milliseconds) and for every process that starts, until the stop file appears. Compiled by everyday.cjs; it has no window itself.
//   window-watch.exe <log file> <stop file>
//   window-watch.exe terminal      starts a console program the wrong way, so that its terminal is seen (to prove the watcher works)
//   window-watch.exe gap <program> <log file> <stop file>      notes when the program's file is not there, and when something small stands in for it
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class WindowWatch {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  delegate void EventProc(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, EventProc f, uint pid, uint thread, uint flags);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr s, ref PE e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr s, ref PE e);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public int x, y; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PE {
    public uint size, usage, pid; public IntPtr heap; public uint module, threads, parent; public int pri; public uint flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string exe;
  }

  static readonly object gate = new object();
  static readonly Dictionary<long, string> open = new Dictionary<long, string>();
  static readonly Dictionary<uint, string> names = new Dictionary<uint, string>();
  static StreamWriter log;
  static EventProc keep;

  static long Now() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds; }
  static string Clean(string s) { return s.Replace("\t", " ").Replace("\r", " ").Replace("\n", " "); }
  static void Say(string kind, string rest) { lock (gate) { log.WriteLine(Now() + "\t" + kind + "\t" + rest); log.Flush(); } }

  static void Seen(IntPtr h) {
    lock (gate) {
      if (open.ContainsKey(h.ToInt64())) return;
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      uint pid; GetWindowThreadProcessId(h, out pid);
      string n; if (!names.TryGetValue(pid, out n)) n = "?";
      string line = h.ToInt64() + "\t" + Clean(c.ToString()) + "\t" + Clean(t.ToString()) + "\t" + pid + "\t" + n;
      open[h.ToInt64()] = line;
      Say("show", line);
    }
  }

  static void Processes() {
    IntPtr s = CreateToolhelp32Snapshot(2, 0);
    var e = new PE(); e.size = (uint)Marshal.SizeOf(typeof(PE));
    if (Process32FirstW(s, ref e)) do {
      bool isNew;
      lock (gate) { string was; isNew = !names.TryGetValue(e.pid, out was) || was != e.exe; if (isNew) names[e.pid] = e.exe; }
      if (isNew) Say("start", e.pid + "\t" + e.exe + "\t" + e.parent + "\t" + (names.ContainsKey(e.parent) ? names[e.parent] : "?"));
    } while (Process32NextW(s, ref e));
    CloseHandle(s);
  }

  static int Main(string[] a) {
    if (a[0] == "gap") {
      string was = "";
      using (var w = new StreamWriter(a[2])) while (!File.Exists(a[3])) {
        var f = new FileInfo(a[1]);
        string now;
        try { now = !f.Exists ? "missing" : f.Length < 5000000 ? "stand-in" : "there"; } catch { now = "missing"; }
        if (now != was) { w.WriteLine(Now() + "\t" + now); w.Flush(); was = now; }
        Thread.Sleep(0); // (as often as it can: a gap is only a few ms)
      }
      return 0;
    }
    // holds a file so that nobody else gets at it, as a virus scanner does, until another file appears
    if (a[0] == "hold") {
      using (new FileStream(a[1], FileMode.Open, FileAccess.Read, FileShare.None)) while (!File.Exists(a[2])) Thread.Sleep(20);
      return 0;
    }
    if (a[0] == "terminal") {
      var info = new ProcessStartInfo("where.exe", "where.exe");
      info.UseShellExecute = false;
      Process.Start(info).WaitForExit();
      return 0;
    }
    log = new StreamWriter(a[0], false, new UTF8Encoding(false));
    // windows that are only up for an instant are told by Windows itself (show = 0x8002)
    keep = (hook, ev, h, obj, child, thread, time) => { if (obj == 0 && h != IntPtr.Zero && GetAncestor(h, 2) == h) Seen(h); };
    var pump = new Thread(() => { SetWinEventHook(0x8002, 0x8002, IntPtr.Zero, keep, 0, 0, 0); MSG m; while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { } });
    pump.IsBackground = true; pump.Start();
    var procs = new Thread(() => { while (true) { Processes(); Thread.Sleep(15); } });
    procs.IsBackground = true; procs.Start();
    Thread.Sleep(300);
    Say("ready", "");
    while (!File.Exists(a[1])) {
      var now = new HashSet<long>();
      EnumWindows((h, p) => { if (IsWindowVisible(h)) { now.Add(h.ToInt64()); Seen(h); } return true; }, IntPtr.Zero);
      lock (gate) {
        var gone = new List<long>();
        foreach (var k in open.Keys) if (!now.Contains(k) && !IsWindowVisible(new IntPtr(k))) gone.Add(k);
        foreach (var k in gone) { Say("hide", open[k]); open.Remove(k); }
      }
      Thread.Sleep(4);
    }
    return 0;
  }
}
