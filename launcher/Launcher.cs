using System;
using System.IO;
using System.Windows.Forms;
using System.Diagnostics;
using System.Reflection;
[assembly: AssemblyTitle("UtaStudio")]
[assembly: AssemblyDescription("日语练歌室")]
[assembly: AssemblyVersion("2.0.0.0")]
class Launcher {
  [STAThread]
  static void Main(string[] args) {
    try {
      string root = AppDomain.CurrentDomain.BaseDirectory;
      string options = args.Length == 1 && args[0]=="--quiet" ? " --quiet" : "";
      if (args.Length == 2 && args[0]=="--practice" && System.Text.RegularExpressions.Regex.IsMatch(args[1],"^[a-f0-9]{24}$"))
        options = " --practice " + args[1];
      string python = Path.Combine(root, @".venv\Scripts\pythonw.exe");
      if (!File.Exists(python) || !File.Exists(Path.Combine(root, @".venv\ready")) ||
          !File.Exists(Path.Combine(root, @".venv\Lib\site-packages\fontTools\__init__.py"))) {
        Process.Start(new ProcessStartInfo(Path.Combine(root, "start.cmd")) {
          WorkingDirectory = root, UseShellExecute = true
        });
        return;
      }
      var p = new ProcessStartInfo(python,"-X utf8 server.py" + options);
      p.WorkingDirectory = root;
      p.UseShellExecute = false;
      p.CreateNoWindow = true;
      Process.Start(p);
    } catch (Exception e) {
      MessageBox.Show("请保持程序所在文件夹完整。\n"+e.Message, "UtaStudio");
    }
  }
}
