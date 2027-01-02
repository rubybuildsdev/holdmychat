Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "C:\Users\ruby\holdmychat"
shell.Run "node dist\index.js", 0, False
