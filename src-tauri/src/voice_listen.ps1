param([string]$Lang = 'zh-CN', [string]$StopFile = '')
$ErrorActionPreference = 'Stop'
try {
  [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
  $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch { }
function Emit([string]$s) {
  try { [Console]::Out.WriteLine($s); [Console]::Out.Flush() } catch { }
}

try {
  Add-Type -AssemblyName System.Speech
  $speechAsm = [System.Speech.Recognition.SpeechRecognitionEngine].Assembly.Location
  $src = @"
using System;
using System.Globalization;
using System.IO;
using System.Speech.Recognition;
using System.Threading;

public static class FangVoiceRunner {
  static volatile bool _done = false;
  static void Out(string s) {
    try { Console.Out.WriteLine(s); Console.Out.Flush(); } catch { }
  }
  static string Clean(string s) {
    if (s == null) return "";
    return s.Replace("\r", " ").Replace("\n", " ").Replace("\t", " ").Trim();
  }
  public static int Run(string lang, string stopFile) {
    _done = false;
    RecognizerInfo pick = null;
    var all = SpeechRecognitionEngine.InstalledRecognizers();
    foreach (var r in all) {
      if (string.Equals(r.Culture.Name, lang, StringComparison.OrdinalIgnoreCase)) { pick = r; break; }
    }
    if (pick == null) {
      foreach (var r in all) {
        if (r.Culture.Name.StartsWith("zh", StringComparison.OrdinalIgnoreCase)) { pick = r; break; }
      }
    }
    if (pick == null && all.Count > 0) pick = all[0];
    if (pick == null) { Out("ERROR\tNO_ENGINE"); return 0; }
    SpeechRecognitionEngine rec = null;
    try {
      rec = new SpeechRecognitionEngine(pick);
      rec.LoadGrammar(new DictationGrammar());
      rec.SetInputToDefaultAudioDevice();
      rec.SpeechHypothesized += delegate(object s, SpeechHypothesizedEventArgs e) {
        try {
          if (e.Result == null) return;
          string t = Clean(e.Result.Text);
          if (t.Length > 0) Out("PARTIAL\t" + t);
        } catch { }
      };
      rec.SpeechRecognized += delegate(object s, SpeechRecognizedEventArgs e) {
        try {
          if (e.Result == null) return;
          string t = Clean(e.Result.Text);
          if (t.Length > 0) {
            Out("FINAL\t" + t + "\t" + e.Result.Confidence.ToString(CultureInfo.InvariantCulture));
          }
        } catch { }
      };
      rec.RecognizeCompleted += delegate(object s, RecognizeCompletedEventArgs e) {
        try {
          if (e.Error != null) Out("ERROR\t" + Clean(e.Error.Message));
          else Out("END\t");
        } catch { }
        _done = true;
      };
      rec.RecognizeAsync(RecognizeMode.Multiple);
      Out("READY\t" + pick.Culture.Name);
      bool stopRequested = false;
      while (!_done) {
        if (!stopRequested && stopFile != null && stopFile.Length > 0 && File.Exists(stopFile)) {
          stopRequested = true;
          // 结束采集但让引擎把已收到的语音识别完，再输出最后的 FINAL/END
          try { rec.RecognizeAsyncStop(); } catch { }
          DateTime t0 = DateTime.UtcNow;
          while (!_done && (DateTime.UtcNow - t0).TotalMilliseconds < 2600) Thread.Sleep(30);
          break;
        }
        Thread.Sleep(40);
      }
      return 0;
    } catch (Exception ex) {
      string m = Clean(ex.Message);
      if (m.IndexOf("audio", StringComparison.OrdinalIgnoreCase) >= 0 ||
          m.IndexOf("device", StringComparison.OrdinalIgnoreCase) >= 0 ||
          m.IndexOf("microphone", StringComparison.OrdinalIgnoreCase) >= 0 ||
          m.IndexOf("input", StringComparison.OrdinalIgnoreCase) >= 0) {
        Out("ERROR\tNO_MIC");
      } else {
        Out("ERROR\t" + m);
      }
      return 0;
    }
  }
}
"@
  Add-Type -TypeDefinition $src -ReferencedAssemblies @($speechAsm, 'System.dll', 'System.Core.dll')
  [FangVoiceRunner]::Run($Lang, $StopFile) | Out-Null
} catch {
  $m = [string]$_.Exception.Message
  if ($m -match 'audio|device|device|microphone|input') { Emit "ERROR`tNO_MIC" }
  else { Emit ("ERROR`t" + ($m -replace "[\r\n\t]+", ' ')) }
}