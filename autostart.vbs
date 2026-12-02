' Logon launcher, installed by "autostart.cmd on" into
' %LOCALAPPDATA%\SatelliteTracker\autostart.vbs (outside any version folder,
' so deleting an old version never breaks it).
'
'   wscript autostart.vbs "<root>" "<fallback dir>"
'
' Looks in <root> for SatelliteTracker-<version>-win-x64 folders (also the
' nested ...-win-x64\SatelliteTracker-<version>-win-x64 left by unzipping into
' a folder of the same name), picks the highest version that has start.vbs,
' and runs "start.vbs /background" there. So a new version only needs to be
' unzipped next to the old one -- no need to run "autostart.cmd on" again.
' If the newest version has no .env yet, the .env of the newest older version
' that has one is copied in (otherwise start.vbs would open Notepad at logon).
' If nothing is found in <root>, <fallback dir> is used.
Option Explicit
Dim sh, fso, root, fallback, best, bestVer, envFrom, envVer
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

If WScript.Arguments.Count > 0 Then root = WScript.Arguments(0)
If WScript.Arguments.Count > 1 Then fallback = WScript.Arguments(1)
best = "" : bestVer = ""
envFrom = "" : envVer = ""

' "1.24.10" -> "00001.00024.00010" so plain string comparison orders versions.
Function VerKey(v)
  Dim parts, i, s
  parts = Split(v, ".")
  s = ""
  For i = 0 To UBound(parts)
    If Not IsNumeric(parts(i)) Then VerKey = "" : Exit Function
    s = s & Right("00000" & CLng(parts(i)), 5) & "."
  Next
  VerKey = s
End Function

' Version from a folder name "SatelliteTracker-<version>-win-x64", else "".
Function VerOf(name)
  Dim pre, suf
  pre = "satellitetracker-" : suf = "-win-x64"
  VerOf = ""
  If Len(name) <= Len(pre) + Len(suf) Then Exit Function
  If LCase(Left(name, Len(pre))) <> pre Then Exit Function
  If LCase(Right(name, Len(suf))) <> suf Then Exit Function
  VerOf = VerKey(Mid(name, Len(pre) + 1, Len(name) - Len(pre) - Len(suf)))
End Function

Sub Consider(dir, ver)
  If ver = "" Then Exit Sub
  If Not fso.FileExists(dir & "\start.vbs") Then Exit Sub
  If ver > bestVer Then best = dir : bestVer = ver
  If fso.FileExists(dir & "\.env") And ver > envVer Then envFrom = dir : envVer = ver
End Sub

Dim f, inner
If root <> "" Then
  If fso.FolderExists(root) Then
    For Each f In fso.GetFolder(root).SubFolders
      Consider f.Path, VerOf(f.Name)
      inner = f.Path & "\" & f.Name
      If fso.FolderExists(inner) Then Consider inner, VerOf(f.Name)
    Next
  End If
End If

If best = "" Then
  If fallback <> "" Then
    If fso.FileExists(fallback & "\start.vbs") Then best = fallback
  End If
End If
If best = "" Then WScript.Quit 1

If Not fso.FileExists(best & "\.env") And envFrom <> "" And envFrom <> best Then
  fso.CopyFile envFrom & "\.env", best & "\.env"
End If

sh.Run "wscript.exe """ & best & "\start.vbs"" /background", 0, False
