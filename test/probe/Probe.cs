// Temporary: which ways of noticing a click work for clicks in other programs' windows? Prints "<way> <ms> <x> <y>".
using System; using System.IO; using System.Runtime.InteropServices; using System.Threading; using System.Windows.Forms;
static class Probe {
  [StructLayout(LayoutKind.Sequential)] struct Device { public ushort Page, Usage; public uint Flags; public IntPtr Window; }
  [StructLayout(LayoutKind.Sequential)] struct P { public int X, Y; }
  delegate IntPtr Hook(int code, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool RegisterRawInputDevices(Device[] d, uint n, uint size);
  [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr i, uint c, IntPtr d, ref uint s, uint h);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, Hook h, IntPtr m, uint t);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int c, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string n);
  static readonly object gate = new object(); static StreamWriter o;
  static void Say(string w) { P p; GetCursorPos(out p); lock (gate) { o.WriteLine(w + " " + (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds.ToString("0") + " " + p.X + " " + p.Y); o.Flush(); } }
  class W : NativeWindow { protected override void WndProc(ref Message m) {
    if (m.Msg == 0xFF) { IntPtr b = Marshal.AllocHGlobal(256); uint s = 256; GetRawInputData(m.LParam, 0x10000003, b, ref s, (uint)(8 + 2 * IntPtr.Size)); if (Marshal.ReadInt32(b) == 0 && (Marshal.ReadInt16(b, 8 + 2 * IntPtr.Size + 4) & 0x15) != 0) Say("raw"); Marshal.FreeHGlobal(b); }
    base.WndProc(ref m); } }
  static Hook keep;
  [STAThread] static void Main(string[] a) {
    o = new StreamWriter(a[0]); int secs = int.Parse(a[1]);
    W w = new W(); CreateParams c = new CreateParams(); c.Parent = new IntPtr(-3); w.CreateHandle(c);
    RegisterRawInputDevices(new Device[] { new Device { Page = 1, Usage = 2, Flags = 0x100, Window = w.Handle } }, 1, (uint)Marshal.SizeOf(typeof(Device)));
    keep = (code, wp, lp) => { if (code >= 0 && (int)wp == 0x201) Say("hook"); return CallNextHookEx(IntPtr.Zero, code, wp, lp); };
    SetWindowsHookEx(14, keep, GetModuleHandle(null), 0);
    Thread t = new Thread(() => { bool was = false; DateTime end = DateTime.UtcNow.AddSeconds(secs); while (DateTime.UtcNow < end) { bool now = (GetAsyncKeyState(1) & 0x8000) != 0; if (now && !was) Say("poll"); was = now; Thread.Sleep(5); } Environment.Exit(0); });
    t.IsBackground = true; t.Start();
    Say("start"); Application.Run();
  }
}
