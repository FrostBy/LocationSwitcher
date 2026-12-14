# Limit accessibility to the isolated browser processes passed by Playwright.
param([Parameter(Mandatory)][string]$BrowserIds)
$folder = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../.output/chrome-mv3')).Path
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName Accessibility
Add-Type -ReferencedAssemblies 'Accessibility' -TypeDefinition '
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class TestPicker {
 [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr hwnd,uint id,ref Guid iid,[MarshalAs(UnmanagedType.Interface)] out Accessibility.IAccessible obj);
 static Accessibility.IAccessible Client(int hwnd){
 var iid=typeof(Accessibility.IAccessible).GUID;Accessibility.IAccessible obj;
 Marshal.ThrowExceptionForHR(AccessibleObjectFromWindow(new IntPtr(hwnd),0xfffffffc,ref iid,out obj));
 return obj;
 }
 public static void Choose(int field,int button,string folder){
 var edit=Client(field);var ok=Client(button);
 if((int)edit.get_accRole(0)!=42 || (int)ok.get_accRole(0)!=43)throw new Exception("Unexpected role");
 edit.set_accValue(0,folder);
 if(edit.get_accValue(0)!=folder)throw new Exception("Folder mismatch");
 ok.accDoDefaultAction(0);
 }
 public delegate bool Callback(IntPtr hwnd,IntPtr lParam);
 [DllImport("user32.dll")] public static extern bool EnumThreadWindows(uint id,Callback cb,IntPtr param);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd,StringBuilder s,int n);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
 public static IntPtr Find(uint id){
    IntPtr result=IntPtr.Zero;
    EnumThreadWindows(id,(h,p)=>{var b=new StringBuilder(128);GetClassName(h,b,128);if(b.ToString()=="#32770" && IsWindowVisible(h)){result=h;return false;}return true;},IntPtr.Zero);
    return result;
 }
}'
$ids = ($BrowserIds -split ',') -as [int[]]
for ($attempt = 0; $attempt -lt 20; $attempt++) {
 $processes=Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object {$_.ProcessName -eq 'chrome'}
 foreach($thread in $processes.Threads){
  $h=[TestPicker]::Find($thread.Id)
  if($h -eq [IntPtr]::Zero){continue}
  $dialog=[Windows.Automation.AutomationElement]::FromHandle($h)
  if($dialog.Current.ProcessId -notin $ids){continue}
  $all=$dialog.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
  $edit=@($all|Where-Object {$_.Current.ClassName -eq 'Edit' -and $_.Current.AutomationId -eq '1152'})
  $ok=@($all|Where-Object {$_.Current.ClassName -eq 'Button' -and $_.Current.AutomationId -eq '1'})
  if($edit.Count -ne 1 -or $ok.Count -ne 1){continue}
  [TestPicker]::Choose($edit[0].Current.NativeWindowHandle,$ok[0].Current.NativeWindowHandle,$folder)
  'Confirmed project directory'
  exit 0
 }
 Start-Sleep -Milliseconds 250
}
throw 'Test Chromium folder picker not located'
