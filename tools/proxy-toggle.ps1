param(
    [Parameter(Mandatory=$true)][ValidateSet('on','off','status')][string]$State
)

$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'

Add-Type -Namespace Win32 -Name WinInet -MemberDefinition @'
[DllImport("wininet.dll", SetLastError = true, CharSet = CharSet.Auto)]
public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);
'@ -ErrorAction SilentlyContinue

function Invoke-Refresh {
    # 通知 WinINet 配置已变更，让浏览器立即重新读取代理设置
    [void][Win32.WinInet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0)  # SETTINGS_CHANGED
    [void][Win32.WinInet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0)  # REFRESH
}

switch ($State) {
    'status' {
        $p = Get-ItemProperty -Path $key
        $s = if ($p.ProxyEnable -eq 1) { "ON  -> $($p.ProxyServer)" } else { 'OFF (direct)' }
        Write-Output "System proxy: $s"
    }
    'off' {
        Set-ItemProperty -Path $key -Name ProxyEnable -Value 0 -Type DWord
        Invoke-Refresh
        Write-Output 'System proxy turned OFF. Browser will use a direct connection.'
        Start-Sleep -Seconds 2
    }
    'on' {
        $p = Get-ItemProperty -Path $key
        $server = $p.ProxyServer
        if ([string]::IsNullOrWhiteSpace($server)) {
            Write-Output 'No proxy server recorded. Start TNTCloud first, then run this again.'
            Start-Sleep -Seconds 3
            exit 1
        }
        Set-ItemProperty -Path $key -Name ProxyEnable -Value 1 -Type DWord
        Invoke-Refresh
        Write-Output "System proxy turned ON -> $server"
        Start-Sleep -Seconds 2
    }
}
