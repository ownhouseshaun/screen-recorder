// For the names check only: the helper also says when it was ready, and why a click got no name.
const fs = require('node:fs')
const f = 'native/win/SnapHelper.cs'
let s = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
const put = (a, b) => { if (!s.includes(a)) throw new Error(`not there: ${a}`); s = s.replace(a, b) }
put('Of(AutomationElement.FromPoint(new System.Windows.Point(p.X, p.Y))); } catch { }', 'Of(AutomationElement.FromPoint(new System.Windows.Point(p.X, p.Y))); } catch (Exception e) { Mouse.Tell("warm error " + e.GetType().Name); }\n    Mouse.Tell("warm after " + (long)(DateTime.Now - Process.GetCurrentProcess().StartTime).TotalMilliseconds);')
put('if (what != null) Mouse.Tell("what " + c.Time + " " + what);', 'if (what != null) Mouse.Tell("what " + c.Time + " " + what); else Mouse.Tell("nothing: " + Kind(AutomationElement.FromPoint(new System.Windows.Point(c.X, c.Y))) + " after " + ((DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - c.Time));')
put('} catch { Thread.Sleep(80); }\n        }', '} catch (Exception e) { Mouse.Tell("error " + e.GetType().Name); Thread.Sleep(80); }\n        }\n        if ((DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - c.Time > 1500) Mouse.Tell("late by " + ((DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - c.Time));')
fs.writeFileSync(f, s)
