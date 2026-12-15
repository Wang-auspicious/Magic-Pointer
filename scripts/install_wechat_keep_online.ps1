# Opt in on a Windows machine that already has an iLink binding.
$ErrorActionPreference = 'Stop'
$taskName = 'Magic Pointer WeChat Inbox'
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$workerDir = Join-Path $env:LOCALAPPDATA 'Magic Pointer\wechat-background'
$worker = Join-Path $workerDir 'wechat_keep_online.ps1'
New-Item -ItemType Directory -Path $workerDir -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'wechat_keep_online.ps1') -Destination $worker -Force
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "{0}"' -f $worker)
$login = New-ScheduledTaskTrigger -AtLogOn -User $owner
$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 2)
$principal = New-ScheduledTaskPrincipal -UserId $owner -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $taskName -Principal $principal -Action $action -Trigger @($login, $repeat) -Settings $settings -Description 'Resume the bound Magic Pointer WeChat inbox in the tray while background running is enabled.' -Force | Out-Null
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName, State
