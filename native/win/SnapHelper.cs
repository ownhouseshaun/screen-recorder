// The small Windows helper that comes with Screen Snap. It is a program without a console, so nothing it does can ever show a terminal
// window (the app used to start PowerShell for these two jobs, and Windows shows its window for an instant before it can be hidden).
// Compiled while packaging (scripts/before-pack.cjs) with the C# compiler that is part of Windows, so it is written in C# 5.
//
//   snap-helper displays
//       Prints the monitors the way FFmpeg's ddagrab numbers them (adapter, output), with each one's place on the desktop, as JSON.
//
//   snap-helper windows [process]
//       Prints the windows that can be seen, front-most first, one a line: "<number> <x> <y> <width> <height> <title>" (without those of the
//       given process, the app itself). For recording a single window.
//
//   snap-helper front <number>
//       Brings that window to the front.
//
//   snap-helper lock <name> [<name>]
//       The sound of a recording goes to FFmpeg through a named pipe. Windows lets everybody on the computer read from a new one, also somebody else who is signed in.
//       This leaves only the person themselves (and Windows) in.
//
//   snap-helper mouse
//       While a recording runs: prints when and where a mouse button goes down or up ("down <ms since 1970> <x> <y>"), so the editor can
//       zoom in there. It asks Windows for the mouse only, in a way that can't slow the mouse down or change anything. It ends when its
//       input is closed, which also happens when the app is gone.
//
//   snap-helper mouse names
//       Also says what was clicked: "what <ms> <kind> <name>" ("what 1766570000123 button Save"), for the written guide. It asks Windows for the
//       name and the kind of the thing under the mouse, the way a screen reader does: never for what is in a box, and nothing about a password
//       box but that it is one.
//
//   snap-helper mouse zoom <number of the window with Pause and Stop>
//       A click with the left button and then Z means "zoom in there": it prints "zoom <ms since 1970> <x> <y>", with the place of the click. For
//       two seconds after a click the Z key is its own, so that no "z" is typed; when any other key goes down first it is an ordinary letter again.
//       Only for that, and only in those two seconds, the keyboard is listened to. Nothing that is typed is printed, kept or counted. "0" and "1" on
//       its input switch this off and on (while the recording is paused).
//
//   snap-helper mouse keys
//       Only when the person switched on "Show the shortcuts I press": the keyboard too. It prints a key only while Ctrl, Alt or Win is held
//       with it, and F1 to F24 ("key <ms since 1970> <key number> <modifiers>"). Everything else that is typed is dropped right here, in
//       Shortcut(): it is never printed, kept or counted.
//
//   snap-helper update --installer <exe> --app <exe> --pid <n> --version <x.y.z> --work <folder> --open <1|0> [--limit <seconds>]
//       Sees one update through from beginning to end: waits until the app has closed, runs the installer, checks that the new version is
//       really there, opens it, and goes away once its window is on the screen. Every wait has an end, so it can't be left hanging; if the
//       installer fails it says so and opens the version that was there. Exit code 0 = updated, 1 = not, 2 = another one is at work.
//       In the work folder: "lock" is held while the program files are being replaced (a copy of the app that is started meanwhile sees
//       it, leaves a file called "open-after" and closes again), and "update.log" says what happened.
//
//   "Screen Snap.exe" (a copy of this program under the app's own name)
//       For some seconds of every update the installer has taken the old program away and not put the new one there yet. Windows then
//       calls the shortcut broken and offers to delete it. So a copy of this helper stands in for the app during the update: when it is
//       clicked, it asks the update to open the app when it is done. If the computer went off half way, it finishes the update.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

[assembly: AssemblyTitle("Screen Snap")]
[assembly: AssemblyProduct("Screen Snap")]
[assembly: AssemblyVersion("0.0.0.0")]

static class Program {
  [STAThread]
  static int Main(string[] args) {
    try {
      if (args.Length > 0 && args[0] == "displays") { Console.Out.Write(Displays.List()); return 0; }
      if (args.Length > 0 && args[0] == "windows") return Windows.List(args.Length > 1 ? uint.Parse(args[1]) : 0);
      if (args.Length > 1 && args[0] == "front") return Windows.Front(new IntPtr(long.Parse(args[1])));
      if (args.Length > 0 && args[0] == "mouse") return Mouse.Listen(Array.IndexOf(args, "keys") > 0, Array.IndexOf(args, "names") > 0, Array.IndexOf(args, "zoom"), args);
      if (args.Length > 1 && args[0] == "lock") return Pipes.Lock(args);
      if (args.Length > 0 && args[0] == "update") return new Update(args).Run();
      string self = Process.GetCurrentProcess().MainModule.FileName;
      if (!string.Equals(Path.GetFileName(self), "snap-helper.exe", StringComparison.OrdinalIgnoreCase)) return StandIn.Clicked();
    } catch (Exception e) { try { Console.Error.Write(e.ToString()); } catch { } }
    return 1;
  }
}

// ---------- pipes ----------

static class Pipes {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr security, uint how, uint flags, IntPtr template);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string text, uint revision, out IntPtr descriptor, IntPtr size);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetKernelObjectSecurity(IntPtr h, uint what, IntPtr descriptor);

  public static int Lock(string[] args) {
    // (P: nothing is inherited; FA: everything; the person, and SY: Windows itself)
    string rule = "D:P(A;;FA;;;" + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value + ")(A;;FA;;;SY)";
    IntPtr descriptor;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptor(rule, 1, out descriptor, IntPtr.Zero)) return 2;
    try {
      for (int i = 1; i < args.Length; i++) {
        // READ_CONTROL and WRITE_DAC: only to change who may use it. All its connections share one rule, also those that are made later.
        IntPtr h = CreateFile(@"\\.\pipe\" + args[i], 0x20000 | 0x40000, 0, IntPtr.Zero, 3, 0, IntPtr.Zero);
        if (h == new IntPtr(-1)) return 3;
        try { if (!SetKernelObjectSecurity(h, 4, descriptor)) return 4; } finally { CloseHandle(h); }
      }
    } finally { LocalFree(descriptor); }
    return 0;
  }
}

// ---------- windows ----------

static class Windows {
  [StructLayout(LayoutKind.Sequential)] struct Box { public int Left, Top, Right, Bottom; }
  delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Box r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int most);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int most);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int what);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int what, out Box value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int what, out int value, int size);

  public static int List(uint not) {
    StringBuilder all = new StringBuilder();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      // GWL_EXSTYLE, WS_EX_TOOLWINDOW: little helpers of a program, not a window of its own
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (not != 0 && pid == not) return true;
      // DWMWA_CLOAKED: there, but not shown (store apps in the background, other desktops)
      int hidden;
      if (DwmGetWindowAttribute(h, 14, out hidden, 4) == 0 && hidden != 0) return true;
      StringBuilder kind = new StringBuilder(64), title = new StringBuilder(260);
      GetClassName(h, kind, 64);
      string k = kind.ToString();
      if (k == "Progman" || k == "WorkerW" || k == "Shell_TrayWnd" || k == "Shell_SecondaryTrayWnd") return true;
      if (GetWindowText(h, title, 260) == 0) return true;
      // DWMWA_EXTENDED_FRAME_BOUNDS: what is seen of it, without the invisible edge for resizing
      Box r;
      if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(Box))) != 0 && !GetWindowRect(h, out r)) return true;
      all.Append(h.ToInt64()).Append(' ').Append(r.Left).Append(' ').Append(r.Top).Append(' ').Append(r.Right - r.Left).Append(' ').Append(r.Bottom - r.Top)
        .Append(' ').Append(title.ToString().Replace('\r', ' ').Replace('\n', ' ')).Append('\n');
      return true;
    }, IntPtr.Zero);
    byte[] text = new UTF8Encoding(false).GetBytes(all.ToString());
    using (Stream o = Console.OpenStandardOutput()) o.Write(text, 0, text.Length);
    return 0;
  }

  public static int Front(IntPtr h) {
    BringWindowToTop(h);
    return SetForegroundWindow(h) ? 0 : 1;
  }
}

// ---------- mouse ----------

static class Mouse {
  [StructLayout(LayoutKind.Sequential)] struct Device { public ushort Page, Usage; public uint Flags; public IntPtr Window; }
  [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
  [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterRawInputDevices(Device[] devices, uint count, uint size);
  [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input, uint command, IntPtr data, ref uint size, uint headerSize);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
  [DllImport("kernel32.dll")] static extern void GetSystemTimePreciseAsFileTime(out long time);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr window, int id, uint held, uint key);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr window, int id);
  [DllImport("user32.dll")] static extern IntPtr SetTimer(IntPtr window, IntPtr id, uint ms, IntPtr call);
  [DllImport("user32.dll")] static extern bool KillTimer(IntPtr window, IntPtr id);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint which);

  const int WM_INPUT = 0x00FF, WM_HOTKEY = 0x0312, WM_TIMER = 0x0113;
  const uint RID_INPUT = 0x10000003, RIDEV_INPUTSINK = 0x100, RIDEV_REMOVE = 1;
  // left, right and middle button
  const int DOWN = 0x01 | 0x04 | 0x10, UP = 0x02 | 0x08 | 0x20;

  class Listener : NativeWindow {
    readonly IntPtr buffer = Marshal.AllocHGlobal(256);
    static readonly int Header = 8 + 2 * IntPtr.Size;

    protected override void WndProc(ref Message m) {
      if (m.Msg == WM_INPUT) try { Read(m.LParam); } catch { }
      else if (m.Msg == WM_HOTKEY) Zoom();
      else if (m.Msg == WM_TIMER) Forget();
      base.WndProc(ref m);
    }

    void Read(IntPtr input) {
      uint size = 256;
      uint got = GetRawInputData(input, RID_INPUT, buffer, ref size, (uint)Header);
      if (got == uint.MaxValue || got < Header + 8) return;
      int type = Marshal.ReadInt32(buffer);
      if (type == 1 && got >= Header + 16) {
        int key = Marshal.ReadInt16(buffer, Header + 6) & 0xFFFF;
        bool up = (Marshal.ReadInt16(buffer, Header + 2) & 1) != 0;
        if (waiting) Other(key, up);
        if (shortcuts) Shortcut(key, up);
      }
      // type 0 = a mouse
      if (type != 0) return;
      int buttons = Marshal.ReadInt16(buffer, Header + 4) & 0xFFFF;
      if ((buttons & (DOWN | UP)) == 0) return;
      long time;
      Point p;
      GetSystemTimePreciseAsFileTime(out time);
      if (!GetCursorPos(out p)) return;
      long ms = time / 10000 - 11644473600000L;
      if ((buttons & DOWN) != 0) {
        // (r: the right button)
        Print("down " + ms + " " + p.X + " " + p.Y + ((buttons & 0x04) != 0 ? " r" : ""));
        if (names != null) names.Ask(ms, p.X, p.Y);
      }
      if ((buttons & UP) != 0) Say("up", ms, p);
      if (zoom && (buttons & 0x01) != 0) Wait(p);
      else if (waiting && (buttons & 0x02) != 0) SetTimer(Handle, new IntPtr(1), AfterClick, IntPtr.Zero);
    }

    // ----- a click and then Z: zoom in there -----

    // For two seconds after a click with the left button the Z key belongs to this program: Windows passes it on to nobody else, so no "z" is typed.
    // As soon as any other key goes down first, or the time is over, it is an ordinary letter again. (Only for that the keyboard is listened to, only
    // in those two seconds, and what is typed is not passed on or kept.)
    const uint AfterClick = 2000;
    const int Z = 0x5A;
    bool waiting, zoomed;
    Point spot;

    void Wait(Point p) {
      // (the app's own bar with Pause and Stop is not what the recording is about)
      if (bar != 0 && GetAncestor(WindowFromPoint(p), 2).ToInt64() == bar) { Forget(); return; }
      spot = p;
      zoomed = false;
      SetTimer(Handle, new IntPtr(1), AfterClick, IntPtr.Zero);
      if (waiting) return;
      waiting = RegisterHotKey(Handle, 1, 0, Z);
      if (waiting && !shortcuts) Keyboard(true);
    }

    void Forget() {
      KillTimer(Handle, new IntPtr(1));
      if (!waiting) return;
      waiting = false;
      UnregisterHotKey(Handle, 1);
      if (!shortcuts) Keyboard(false);
    }

    void Other(int key, bool up) {
      // (Z is held on to until it is let go: a key that is held down repeats itself, and the rest of them would be typed)
      if (key == Z ? up && zoomed : !up) Forget();
    }

    void Zoom() {
      if (!waiting || zoomed) return;
      zoomed = true;
      long time;
      GetSystemTimePreciseAsFileTime(out time);
      Say("zoom", time / 10000 - 11644473600000L, spot);
    }

    void Keyboard(bool on) {
      Device[] one = new Device[] { new Device { Page = 1, Usage = 6, Flags = on ? RIDEV_INPUTSINK : RIDEV_REMOVE, Window = on ? Handle : IntPtr.Zero } };
      RegisterRawInputDevices(one, 1, (uint)Marshal.SizeOf(typeof(Device)));
    }

    static bool Held(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }
    // held down, so that a key that repeats itself counts once
    int last;

    // A key went down (or up). Passed on only when it is a shortcut. Whether Ctrl, Alt and Win are held is asked of Windows every time and not
    // remembered: if one of them was let go while nobody told us (the lock screen), everything typed after that would look like a shortcut.
    void Shortcut(int key, bool up) {
      if (up) { if (key == last) last = 0; return; }
      if (key == last || key <= 0 || key >= 255) return;
      // Shift, Ctrl, Alt, Caps Lock, Win, Num Lock, Scroll Lock by themselves
      if ((key >= 0x10 && key <= 0x12) || key == 0x14 || key == 0x5B || key == 0x5C || key == 0x90 || key == 0x91 || (key >= 0xA0 && key <= 0xA5)) return;
      bool ctrl = Held(0x11), alt = Held(0x12), win = Held(0x5B) || Held(0x5C);
      bool function = key >= 0x70 && key <= 0x87;
      if (!ctrl && !alt && !win && !function) return;
      // AltGr (the right Alt key) types characters, and so does Alt with the numbers on the number pad
      if (Held(0xA5) || (alt && !ctrl && !win && key >= 0x60 && key <= 0x69)) return;
      last = key;
      long time;
      GetSystemTimePreciseAsFileTime(out time);
      int mods = (ctrl ? 1 : 0) | (alt ? 2 : 0) | (Held(0x10) ? 4 : 0) | (win ? 8 : 0);
      Print("key " + (time / 10000 - 11644473600000L) + " " + key + " " + mods);
    }

    static void Say(string what, long ms, Point p) { Print(what + " " + ms + " " + p.X + " " + p.Y); }

    internal static void Print(string line) {
      try { lock (typeof(Listener)) {
        byte[] text = new UTF8Encoding(false).GetBytes(line + "\n");
        output.Write(text, 0, text.Length);
        output.Flush(); }
      } catch { Environment.Exit(0); }
    }
  }

  // Held on to for as long as the program runs. As a local variable it was thrown away as rubbish while the mouse was being moved about
  // (nothing in the code uses it after the start), and from then on no click was noticed any more.
  static Listener window;
  static readonly Stream output = Console.OpenStandardOutput();
  static Names names;
  static bool shortcuts;
  // (off while the recording is paused)
  static volatile bool zoom;
  static long bar;

  internal static void Tell(string line) { Listener.Print(line); }

  public static int Listen(bool keys, bool what, int zoomAt, string[] args) {
    bool z = zoomAt > 0;
    shortcuts = keys;
    zoom = z;
    if (z && zoomAt + 1 < args.Length) long.TryParse(args[zoomAt + 1], out bar);
    if (what) try { names = new Names(); } catch { }
    window = new Listener();
    // a window that only gets messages: it is never on the screen
    CreateParams make = new CreateParams();
    make.Parent = new IntPtr(-3);
    window.CreateHandle(make);
    Device mouse = new Device { Page = 1, Usage = 2, Flags = RIDEV_INPUTSINK, Window = window.Handle };
    Device keyboard = new Device { Page = 1, Usage = 6, Flags = RIDEV_INPUTSINK, Window = window.Handle };
    Device[] wanted = keys ? new Device[] { mouse, keyboard } : new Device[] { mouse };
    if (!RegisterRawInputDevices(wanted, (uint)wanted.Length, (uint)Marshal.SizeOf(typeof(Device)))) return 1;
    Thread end = new Thread(delegate() {
      try {
        Stream input = Console.OpenStandardInput();
        byte[] some = new byte[64];
        int got;
        while ((got = input.Read(some, 0, some.Length)) > 0) {
          // "0": a Z is just a Z for now; "1": zoom again
          for (int i = 0; i < got; i++) if (z && (some[i] == '0' || some[i] == '1')) zoom = some[i] == '1';
          // (also when it was waiting for one just now: as if the time was over)
          if (z && !zoom) PostMessage(window.Handle, WM_TIMER, new IntPtr(1), IntPtr.Zero);
        }
      } catch { }
      Environment.Exit(0);
    });
    end.IsBackground = true;
    end.Start();
    Listener.Print("ready");
    Application.Run();
    return 0;
  }
}

// ---------- names ----------

/** Finds out what is under the mouse when it is clicked. On a thread of its own: a program can take long to answer, and clicks must not wait. */
class Names {
  struct Click { public long Time; public double X, Y; public IntPtr Window; }
  [StructLayout(LayoutKind.Sequential)] struct Spot { public int X, Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Spot p);
  readonly Queue<Click> asked = new Queue<Click>();
  readonly AutoResetEvent more = new AutoResetEvent(false);

  public Names() {
    Thread t = new Thread(() => { try { Work(); } catch { } }); // (also when this Windows lacks what it takes)
    t.SetApartmentState(ApartmentState.MTA);
    t.IsBackground = true;
    t.Start();
  }

  public void Ask(long time, int x, int y) {
    lock (asked) asked.Enqueue(new Click { Time = time, X = x, Y = y, Window = WindowFromPoint(new Spot { X = x, Y = y }) });
    more.Set();
  }

  void Work() {
    // the first question takes the longest, as everything it needs is loaded then: get that over with before there is a click (the answer goes nowhere)
    try { System.Drawing.Point p = System.Windows.Forms.Cursor.Position; Of(AutomationElement.FromPoint(new System.Windows.Point(p.X, p.Y))); } catch { }
    long ready = Now();
    while (true) {
      more.WaitOne();
      while (true) {
        Click c;
        lock (asked) { if (asked.Count == 0) break; c = asked.Dequeue(); }
        // (after a second and a half, what is there is no longer what was clicked; until then a program that is too busy to answer is asked again. The very first
        // time on a slow computer it can take longer than that before anything can be asked: a click from before then still counts while its window is there)
        while (Now() - c.Time <= 1500 || (c.Time < ready && Now() - ready <= 1500 && Now() - c.Time <= 8000 && WindowFromPoint(new Spot { X = (int)c.X, Y = (int)c.Y }) == c.Window)) {
          try {
            string what = Of(AutomationElement.FromPoint(new System.Windows.Point(c.X, c.Y)));
            if (what != null) Mouse.Tell("what " + c.Time + " " + what);
            break;
          } catch { Thread.Sleep(80); }
        }
      }
    }
  }

  static long Now() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds; }

  // things that are clicked for what they are; the words and the picture on a button are parts of it
  static readonly HashSet<string> Whole = new HashSet<string> { "button", "splitbutton", "hyperlink", "menuitem", "tabitem", "checkbox", "radiobutton", "combobox", "listitem", "treeitem", "dataitem", "edit" };
  static readonly HashSet<string> Part = new HashSet<string> { "text", "image", "headeritem" };

  static string Kind(AutomationElement e) { return e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant(); }

  static string Of(AutomationElement e) {
    string part = null;
    for (int up = 0; e != null && up < 4; up++) {
      string kind = Kind(e);
      if (kind == "edit" && e.Current.IsPassword) return "password";
      string name = Clean(e.Current.Name);
      if (Whole.Contains(kind)) return kind + (name != "" ? " " + name : part != null && kind != "edit" ? " " + part : "");
      if (part == null && Part.Contains(kind) && name != "") part = name;
      if (!Part.Contains(kind) && up > 0) break;
      e = TreeWalker.ControlViewWalker.GetParent(e);
    }
    return part != null ? "text " + part : null;
  }

  /** One line, and not a whole paragraph. */
  static string Clean(string s) {
    if (s == null) return "";
    s = System.Text.RegularExpressions.Regex.Replace(s, "[\\s\\p{C}]+", " ").Trim();
    return s.Length > 80 ? "" : s;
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

// ---------- the stand-in ----------

static class StandIn {
  /** What an update is busy with, in the work folder: installer, app, version. It is there from the beginning to the end of an update. */
  public const string Job = "job.txt";

  public static bool Is(string file) {
    try { return new FileInfo(file).Length < 5000000 && FileVersionInfo.GetVersionInfo(file).OriginalFilename == "snap-helper.exe"; } catch { return false; }
  }

  public static int Clicked() {
    string work = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Screen Snap", "updating");
    string gate = Path.Combine(work, "lock");
    bool busy = false;
    if (File.Exists(gate)) {
      try { new FileStream(gate, FileMode.Open, FileAccess.ReadWrite, FileShare.None).Dispose(); } catch { busy = true; }
    }
    if (busy) { File.WriteAllText(Path.Combine(work, "open-after"), ""); return 0; }
    // no update at work, and still this is here instead of the app: the update was cut off
    string job = Path.Combine(work, Job), helper = Path.Combine(work, "snap-helper.exe");
    if (File.Exists(job) && File.Exists(helper)) {
      string[] j = File.ReadAllLines(job);
      if (j.Length >= 3 && File.Exists(j[0])) {
        ProcessStartInfo info = new ProcessStartInfo(helper, "update --installer \"" + j[0] + "\" --app \"" + j[1] + "\" --pid 0 --version " + j[2] + " --work \"" + work + "\" --open 1");
        info.UseShellExecute = false;
        info.WorkingDirectory = work;
        Process.Start(info).Dispose();
        return 0;
      }
    }
    MessageBox.Show("An update was cut off before it was finished. Please install Screen Snap again; your recordings and settings are kept.", "Screen Snap", MessageBoxButtons.OK, MessageBoxIcon.Information);
    return 1;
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
    try { File.WriteAllLines(JobFile, new string[] { installer, app, version }); } catch { }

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
  string JobFile { get { return Path.Combine(work, StandIn.Job); } }
  void Release() { if (held != null) { held.Dispose(); held = null; } }

  void Work() {
    bool cutOff = StandIn.Is(app); // an earlier update that never got to its end
    WaitForExit();
    bool held = !cutOff && Hold();
    bool good = false;
    for (int attempt = 1; attempt <= 2 && !good; attempt++) {
      if (attempt > 1) Thread.Sleep(1500);
      int code = Install("--updated /S" + (cutOff || attempt > 1 ? Where() : ""), limit);
      good = Installed();
      Note("installer, try " + attempt + ": exit " + code + ", version now " + VersionNow());
      if (code == TimedOut) break;
    }
    if (good) { try { File.Delete(Held); } catch { } }
    else if (File.Exists(Held) && (held || cutOff)) GiveBack();
    // half way is the one state that must not be left behind: without the program the shortcut opens nothing
    if (!good && !File.Exists(app)) {
      Note("the program is missing: running the installer with its own window");
      notice.Say("Please finish the installation in the window that opens.");
      Install("--updated" + Where(), 900);
      good = Installed();
    }
    result = good ? 0 : 1;
    bool wanted = open || File.Exists(OpenAfter);
    try { File.Delete(JobFile); } catch { }
    Release(); // from here on the app may start
    if (!wanted) { Thread.Sleep(400); wanted = File.Exists(OpenAfter); } // someone clicked at the very last moment
    try { File.Delete(OpenAfter); } catch { }
    if (!good) notice.Say(File.Exists(app) ? "The update didn’t go through, so nothing was changed. Screen Snap will try again later." : "The update didn’t go through. Please install Screen Snap again.");
    if (File.Exists(app) && wanted) OpenApp();
    if (!good) Thread.Sleep(6000); // long enough to read it
  }

  string Held { get { return Path.Combine(work, "app.exe"); } }

  /**
   * Takes the program itself out of the way and puts the stand-in in its place, before the installer begins. From then on a click can't start
   * the old version in the middle of it all, and if the installer fails the program is put back.
   */
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateHardLink(string link, string file, IntPtr none);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool MoveFileEx(string from, string to, int how);
  /** Puts `from` in the place of `to` in one step: `to` is there all the time, first the old one and then the new one. */
  static bool Swap(string from, string to) { return MoveFileEx(from, to, 1); }

  /** Closes the app if it was just started, and remembers that it is wanted. Says whether there was one. */
  bool Clear() {
    bool any = false;
    foreach (Process p in Running()) {
      any = true;
      try { p.Kill(); p.WaitForExit(2000); } catch { }
    }
    if (any) try { File.WriteAllText(OpenAfter, ""); } catch { }
    return any;
  }

  bool Hold() {
    string dir = Path.GetDirectoryName(app), spare = Path.Combine(dir, "stand-in.tmp");
    try {
      File.Copy(Process.GetCurrentProcess().MainModule.FileName, spare, true);
      File.Delete(Held);
      // The program gets a second name, and the stand-in takes its first one, in one step: there is no moment in which the shortcut has nothing
      // to open. (Taking one away and then putting the other there leaves a few milliseconds, and a click in them gives an error message.)
      if (CreateHardLink(Held, app, IntPtr.Zero)) {
        // (With somebody who keeps clicking there is a copy starting nearly all the time, on a slow computer: so it takes its time, and has it.)
        DateTime until = DateTime.UtcNow.AddSeconds(10);
        for (int i = 0; i < 2 || DateTime.UtcNow < until; i++) {
          if (Swap(spare, app)) { Note("the stand-in is in place" + (i > 0 ? " (try " + (i + 1) + ")" : "")); return true; }
          // A program that runs can't be replaced. Someone clicked the shortcut, and the app is starting: it would see the update, leave word that
          // it is wanted and close again. That takes it a second, and with another click there is another one. So this is done for it, at once.
          if (i < 2 || !Clear()) Thread.Sleep(50); // (or somebody, a virus scanner perhaps, is just looking at the file)
        }
        File.Delete(Held);
      }
      Note("not in one step: " + Marshal.GetLastWin32Error());
      File.Move(app, Held);
    } catch (Exception e) { // (a folder this program may not write in: the installer asks for permission itself)
      Note("the app stays where it is: " + e.Message);
      try { File.Delete(spare); } catch { }
      return false;
    }
    try { File.Move(spare, app); } catch (Exception e) { Note("no stand-in yet: " + e.Message); }
    Note("the stand-in is in place");
    return true;
  }

  /** The installer failed. If the rest of the old version is still there, its program goes back where it was. */
  void GiveBack() {
    string dir = Path.GetDirectoryName(app);
    if (!File.Exists(Path.Combine(dir, "resources", "app.asar"))) { Note("the old version is not whole any more"); return; }
    for (int i = 0; i < 30; i++) {
      try {
        if (!Swap(Held, app)) {
          if (StandIn.Is(app)) File.Delete(app);
          if (!File.Exists(app)) File.Move(Held, app);
        }
        Note("the old version is back");
        return;
      } catch (Exception e) { if (i == 29) Note("could not put the old version back: " + e.Message); Thread.Sleep(200); }
    }
  }

  /** The folder the app was in. Needed when the old version's entry in Windows is gone already, because the installer reads the folder there. */
  string Where() {
    string dir = Path.GetDirectoryName(app);
    bool everyone = false;
    foreach (Environment.SpecialFolder f in new Environment.SpecialFolder[] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86 }) {
      string p = Environment.GetFolderPath(f);
      if (p != "" && dir.StartsWith(p + "\\", StringComparison.OrdinalIgnoreCase)) everyone = true;
    }
    return (everyone ? " /allusers" : " /currentuser") + " \"/D=" + dir + "\""; // (quotes around all of it: the installer reads it up to the first space otherwise)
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
    ManualResetEvent stop = new ManualResetEvent(false);
    Thread keeper = new Thread(() => Keep(stop));
    keeper.IsBackground = true;
    keeper.Priority = ThreadPriority.AboveNormal;
    keeper.Start();
    try { return RunInstaller(args, seconds); }
    finally {
      stop.Set();
      keeper.Join(5000);
      for (int i = 0; i < 20 && StandIn.Is(app); i++) { try { File.Delete(app); } catch { Thread.Sleep(100); } }
    }
  }

  /**
   * Puts the stand-in back whenever the installer has taken it away and has nothing there yet. Only when every old file is gone: before that
   * the installer may still change its mind and put the old files back, and then nothing may be in their way. (When Hold has put the
   * program itself in a safe place, there is nothing to be in the way of.)
   */
  void Keep(ManualResetEvent stop) {
    string dir = Path.GetDirectoryName(app), spare = Path.Combine(work, "stand-in.exe"), self = Process.GetCurrentProcess().MainModule.FileName;
    int times = 0;
    try { File.Copy(self, spare, true); } catch (Exception e) { Note("no stand-in: " + e.Message); return; }
    while (!stop.WaitOne(10)) {
      try {
        if (File.Exists(app) || !(File.Exists(Held) || Empty(dir))) continue;
        Directory.CreateDirectory(dir);
        File.Move(spare, app); // in one go, and never over the real one
        if (times++ == 0) Note("the old version is gone: the stand-in is in its place");
      } catch { }
      try { if (!File.Exists(spare)) File.Copy(self, spare, true); } catch { }
    }
    try { File.Delete(spare); } catch { }
  }

  static bool Empty(string dir) {
    if (!Directory.Exists(dir)) return true;
    foreach (string f in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories)) return false;
    return true;
  }

  int RunInstaller(string args, int seconds) {
    try {
      ProcessStartInfo info = new ProcessStartInfo(installer, args);
      info.UseShellExecute = false;
      info.EnvironmentVariables["SCREEN_SNAP_UPDATING"] = "1"; // see installer.nsh
      if (StandIn.Is(app)) info.EnvironmentVariables["SCREEN_SNAP_HELD"] = "1"; // see before-pack.cjs: the stand-in stays where it is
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
