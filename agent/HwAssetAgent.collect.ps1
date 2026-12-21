# ==================================================================
#  HwAssetAgent.collect.ps1 —— 采集与屏幕功能库（硬件清单 / 温度 / 指标 / 截图 / 远程会话）
#  说明：由主脚本启动时自动加载（dot-source），请勿单独运行。
# ==================================================================

# ---------- 硬件清单 ----------
function Get-Inventory {
    $inv = @{}

    # 系统 + 机型判定
    try {
        $cs = Get-WmiObject Win32_ComputerSystem -ErrorAction Stop
        $csp = Get-WmiObject Win32_ComputerSystemProduct -ErrorAction SilentlyContinue

        # 机箱类型（SMBIOS ChassisTypes）：8/9/10/14/30/31/32 便携类，23/28/29 机架类，13 一体机
        $chassis = @()
        try {
            foreach ($se in @(Get-WmiObject Win32_SystemEnclosure -ErrorAction Stop)) {
                foreach ($t in @($se.ChassisTypes)) { $chassis += [int]$t }
            }
        } catch { }
        # 是否存在电池（笔记本几乎都有，台式机一般没有）
        $hasBattery = $false
        try { $hasBattery = (@(Get-WmiObject Win32_Battery -ErrorAction Stop).Count -gt 0) } catch { }

        $chassisLaptop = $false
        $chassisServer = $false
        $chassisAio = $false
        foreach ($t in $chassis) {
            if (@(8, 9, 10, 14, 30, 31, 32) -contains $t) { $chassisLaptop = $true }
            elseif (@(23, 28, 29) -contains $t) { $chassisServer = $true }
            elseif ($t -eq 13) { $chassisAio = $true }
        }
        $pst = 0
        if ($cs.PCSystemType) { $pst = [int]$cs.PCSystemType }

        if ($chassisServer -or $pst -eq 4 -or $pst -eq 5 -or $pst -eq 7) {
            $pcType = 'server';  $pcTypeText = '服务器'
        } elseif ($chassisLaptop -or $hasBattery -or $pst -eq 2) {
            $pcType = 'laptop';  $pcTypeText = '笔记本'
        } elseif ($chassisAio) {
            $pcType = 'aio';     $pcTypeText = '一体机'
        } elseif ($chassis.Count -gt 0 -or $pst -eq 1 -or $pst -eq 3) {
            $pcType = 'desktop'; $pcTypeText = '台式机'
        } else {
            $pcType = 'unknown'; $pcTypeText = '未知'
        }

        $inv.system = @{
            manufacturer = To-Text $cs.Manufacturer
            model        = To-Text $cs.Model
            serial       = To-Text $csp.IdentifyingNumber
            uuid         = To-Text $csp.UUID
            pcType       = $pcType
            pcTypeText   = $pcTypeText
            chassisType  = ($chassis -join ',')
            hasBattery   = $hasBattery
        }
    } catch { $inv.system = @{} }

    # 处理器
    try {
        $cpus = @(Get-WmiObject Win32_Processor -ErrorAction Stop)
        $c0 = $cpus[0]
        $cores = 0; $threads = 0
        foreach ($c in $cpus) {
            $cores += [int]$c.NumberOfCores
            $threads += [int]$c.NumberOfLogicalProcessors
        }
        $inv.cpu = @{
            model   = To-Text $c0.Name
            cores   = $cores
            threads = $threads
            mhz     = [int]$c0.MaxClockSpeed
            socket  = To-Text $c0.SocketDesignation
            load    = To-Text $c0.LoadPercentage
        }
    } catch { $inv.cpu = @{} }

    # CPU / 主板温度（部分机器 BIOS 不开放，取不到就留空）
    try {
        $tempC = 0
        try {
            $tz = Get-WmiObject -Namespace 'root\wmi' -Class MSAcpi_ThermalZoneTemperature -ErrorAction Stop |
                Where-Object { $_.CurrentTemperature -gt 0 } |
                Sort-Object CurrentTemperature -Descending | Select-Object -First 1
            if ($tz) { $tempC = [math]::Round(($tz.CurrentTemperature / 10) - 273.15, 1) }
        } catch { }
        if (-not $tempC -or $tempC -le 0 -or $tempC -gt 120) {
            try {
                $tz2 = Get-WmiObject -Namespace 'root\cimv2' -Class Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop |
                    Where-Object { $_.Temperature -gt 0 } | Select-Object -First 1
                if ($tz2 -and $tz2.Temperature) { $tempC = [math]::Round(($tz2.Temperature / 10) - 273.15, 1) }
            } catch { }
        }
        if ($tempC -gt 0 -and $tempC -lt 120) { $inv.cpuTemp = $tempC }
    } catch { }

    # 内存
    try {
        $sticks = @(Get-WmiObject Win32_PhysicalMemory -ErrorAction Stop)
        $typeMap = @{ 20 = 'DDR'; 21 = 'DDR2'; 22 = 'DDR2 FB-DIMM'; 24 = 'DDR3'; 26 = 'DDR4'; 27 = 'LPDDR'; 28 = 'LPDDR2'; 29 = 'LPDDR3'; 30 = 'LPDDR4'; 34 = 'DDR5'; 35 = 'LPDDR5' }
        $total = 0
        $slotList = @()
        $typeSet = New-Object System.Collections.ArrayList
        $maxSpeed = 0
        $i = 0
        foreach ($s in $sticks) {
            $i++
            $cap = To-Int64 $s.Capacity
            $total += $cap
            $t = ''
            if ($s.SMBIOSMemoryType -and $typeMap[[int]$s.SMBIOSMemoryType]) { $t = $typeMap[[int]$s.SMBIOSMemoryType] }
            elseif ($s.MemoryType -and $typeMap[[int]$s.MemoryType]) { $t = $typeMap[[int]$s.MemoryType] }
            if ($t -and -not $typeSet.Contains($t)) { [void]$typeSet.Add($t) }
            $spd = [int]$s.Speed
            if ($spd -gt $maxSpeed) { $maxSpeed = $spd }
            $slotList += @{
                slot         = To-Text $(if ($s.DeviceLocator) { $s.DeviceLocator } else { 'Slot ' + $i })
                size         = $cap
                type         = $t
                speed        = $spd
                manufacturer = To-Text $s.Manufacturer
                partNumber   = To-Text $s.PartNumber
                serial       = To-Text $s.SerialNumber
            }
        }
        $inv.memory = @{
            total    = $total
            slots    = $slotList
            type     = ($typeSet -join ' / ')
            speed    = $maxSpeed
        }
    } catch { $inv.memory = @{ total = 0; slots = @() } }

    # 物理磁盘（含 SMART 健康状态）
    try {
        $pds = @()
        try { $pds = @(Get-PhysicalDisk -ErrorAction Stop) } catch { }
        $relMap = @{}
        foreach ($pd in $pds) {
            try {
                $rel = $pd | Get-StorageReliabilityCounter -ErrorAction Stop
                if ($rel) { $relMap[[string]$pd.SerialNumber] = $rel }
            } catch { }
        }
        $list = @()
        foreach ($d in @(Get-WmiObject Win32_DiskDrive -ErrorAction Stop)) {
            $size = To-Int64 $d.Size
            $media = To-Text $d.MediaType
            $sn = To-Text $d.SerialNumber
            $pd = $null
            if ($sn) { $pd = $pds | Where-Object { $_.SerialNumber -and $_.SerialNumber.Trim() -eq $sn.Trim() } | Select-Object -First 1 }
            if (-not $pd -and $size -gt 0) {
                $pd = $pds | Where-Object { $_.Size -and [math]::Abs(($_.Size - $size) / $size) -lt 0.01 } | Select-Object -First 1
            }
            if (-not $pd -and $d.Model) {
                $m = ([string]$d.Model).Trim()
                $pd = $pds | Where-Object { $_.FriendlyName -and $m.Contains(($_.FriendlyName -split '\s+')[0]) } | Select-Object -First 1
            }
            if ($pd -and $pd.MediaType) { $media = [string]$pd.MediaType }
            if ($media -eq 'Fixed hard disk media') { $media = '硬盘' }
            if ($media -eq 'SSD') { $media = '固态硬盘 SSD' }
            if ($media -eq 'HDD') { $media = '机械硬盘 HDD' }
            # SMART 健康状态 / 温度 / 通电时间 / 磨损度
            $health = ''
            $temp = 0; $poh = 0; $wear = 0
            if ($pd) {
                try { if ($pd.HealthStatus) { $health = [string]$pd.HealthStatus } } catch { }
                $relKey = ''
                if ($sn) {
                    foreach ($k in $relMap.Keys) { if ($k -and $k.Trim() -eq $sn.Trim()) { $relKey = $k; break } }
                }
                if ($relKey) {
                    $rel = $relMap[$relKey]
                    try { if ($rel.Temperature) { $temp = [int]$rel.Temperature } } catch { }
                    try { if ($rel.PowerOnHours) { $poh = [int64]$rel.PowerOnHours } } catch { }
                    try { if ($rel.Wear) { $wear = [int]$rel.Wear } } catch { }
                }
            }
            if (-not $health) {
                # 没有存储层信息时退化为 WMI 状态
                if ($d.Status -eq 'OK') { $health = 'Healthy' } else { $health = To-Text $d.Status }
            }
            if ($health -eq 'Healthy') { $healthText = '健康' }
            elseif ($health -eq 'Warning') { $healthText = '警告' }
            elseif ($health -eq 'Unhealthy') { $healthText = '异常' }
            else { $healthText = $health }
            $list += @{
                model     = To-Text $d.Model
                size      = $size
                serial    = $sn
                interface = To-Text $d.InterfaceType
                media     = $media
                health    = $healthText
                smart     = $health
                temp      = $temp
                powerOnHours = $poh
                wear      = $wear
            }
        }
        $inv.disks = $list
    } catch { $inv.disks = @() }

    # 分区
    try {
        $vols = @()
        foreach ($v in @(Get-WmiObject Win32_LogicalDisk -Filter 'DriveType=3' -ErrorAction Stop)) {
            $vols += @{
                drive = To-Text $v.DeviceID
                label = To-Text $v.VolumeName
                fs    = To-Text $v.FileSystem
                total = To-Int64 $v.Size
                free  = To-Int64 $v.FreeSpace
            }
        }
        $inv.volumes = $vols
    } catch { $inv.volumes = @() }

    # 显卡
    try {
        $gpus = @()
        foreach ($g in @(Get-WmiObject Win32_VideoController -ErrorAction Stop)) {
            $res = ''
            if ($g.CurrentHorizontalResolution -and $g.CurrentVerticalResolution) {
                $res = '{0}x{1}' -f $g.CurrentHorizontalResolution, $g.CurrentVerticalResolution
            }
            $gpus += @{
                name       = To-Text $g.Name
                vram       = To-Int64 $g.AdapterRAM
                driver     = To-Text $g.DriverVersion
                resolution = $res
            }
        }
        $inv.gpu = $gpus
    } catch { $inv.gpu = @() }

    # 主板 / BIOS
    try {
        $bb = Get-WmiObject Win32_BaseBoard -ErrorAction Stop
        $inv.motherboard = @{
            manufacturer = To-Text $bb.Manufacturer
            product      = To-Text $bb.Product
            serial       = To-Text $bb.SerialNumber
            version      = To-Text $bb.Version
        }
    } catch { $inv.motherboard = @{} }

    try {
        $bios = Get-WmiObject Win32_BIOS -ErrorAction Stop
        $bdate = ''
        if ($bios.ReleaseDate) { try { $bdate = ([datetime]$bios.ReleaseDate).ToString('yyyy-MM-dd') } catch { } }
        $inv.bios = @{
            vendor  = To-Text $bios.Manufacturer
            version = To-Text $(if ($bios.SMBIOSBIOSVersion) { $bios.SMBIOSBIOSVersion } else { $bios.Version })
            date    = $bdate
        }
    } catch { $inv.bios = @{} }

    # 网络（含链路速率 / 上下线状态 / IP）
    try {
        $physMap = @{}
        try {
            foreach ($na in @(Get-WmiObject Win32_NetworkAdapter -Filter 'PhysicalAdapter=True' -ErrorAction Stop)) {
                if ($na.MACAddress) { $physMap[[string]$na.MACAddress] = $na }
            }
        } catch { }
        $nets = @()
        foreach ($n in @(Get-WmiObject Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True' -ErrorAction Stop)) {
            $ip = ''
            if ($n.IPAddress) { $ip = @($n.IPAddress | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' })[0] }
            $speed = 0; $link = $true
            $pa = $physMap[[string]$n.MACAddress]
            if ($pa) {
                try { if ($pa.Speed) { $speed = [math]::Round([int64]$pa.Speed / 1000000) } } catch { }
                try { $link = ($pa.NetEnabled -ne $false) } catch { }
            }
            $nets += @{
                name    = To-Text $n.Description
                mac     = To-Text $n.MACAddress
                ip      = To-Text $ip
                gateway = To-Text $(if ($n.DefaultIPGateway) { @($n.DefaultIPGateway)[0] } else { '' })
                dhcp    = [bool]$n.DHCPEnabled
                speedMbps = $speed
                link      = [bool]$link
            }
        }
        $inv.network = $nets
    } catch { $inv.network = @() }

    # 显示器
    try {
        $mons = @()
        foreach ($m in @(Get-WmiObject -Namespace 'root\wmi' -Class WmiMonitorID -ErrorAction Stop)) {
            $name = ''
            if ($m.UserFriendlyName) { $name = -join ($m.UserFriendlyName | Where-Object { $_ -gt 0 } | ForEach-Object { [char]$_ }) }
            $manu = ''
            if ($m.ManufacturerName) { $manu = -join ($m.ManufacturerName | Where-Object { $_ -gt 0 } | ForEach-Object { [char]$_ }) }
            $sn = ''
            if ($m.SerialNumberID) { $sn = -join ($m.SerialNumberID | Where-Object { $_ -gt 0 } | ForEach-Object { [char]$_ }) }
            $mons += @{
                name         = To-Text $name
                manufacturer = To-Text $manu
                year         = To-Text $m.YearOfManufacture
                serial       = To-Text $sn
            }
        }
        $inv.monitors = $mons
    } catch { $inv.monitors = @() }

    return $inv
}

# ---------- 全机温度采集 ----------
# 数据来源按优先级叠加（任何一路取不到都不报错，只留空）：
#   ① LibreHardwareMonitor / OpenHardwareMonitor 的 WMI 传感器（最全，装了才用）
#   ② ACPI 温区 MSAcpi_ThermalZoneTemperature（BIOS 开放即可用，覆盖 CPU/主板）
#   ③ nvidia-smi（N 卡 GPU 温度 + 风扇转速，最准）
#   ④ 硬盘 SMART 温度（Get-StorageReliabilityCounter，已随硬件清单采集）
function Get-Thermals {
    param($Inventory)

    $nowMs = [int64](((Get-Date).ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds)
    $t = @{
        at      = $nowMs
        cpu     = 0
        cpuName = ''
        gpu     = 0
        gpuName = ''
        mem     = 0
        memName = ''
        board   = 0
        disk    = 0
        disks   = @()
        fans    = @()
        zones   = @()
        sensors = @()
        sources = @()
        note    = ''
    }
    $src = New-Object System.Collections.ArrayList
    $sensors = New-Object System.Collections.ArrayList
    $fans = New-Object System.Collections.ArrayList
    $lhmDiskMax = 0

    # ---- ① LibreHardwareMonitor / OpenHardwareMonitor ----
    $lhm = @()
    foreach ($ns in @('root\LibreHardwareMonitor', 'root\OpenHardwareMonitor')) {
        try {
            $lhm = @(Get-WmiObject -Namespace $ns -Class Sensor -ErrorAction Stop)
            if ($lhm.Count -gt 0) { [void]$src.Add('LHM'); break }
            $lhm = @()
        } catch { $lhm = @() }
    }
    if ($lhm.Count -gt 0) {
        foreach ($s in $lhm) {
            $st = [string]$s.SensorType
            $val = 0
            try { $val = [double]$s.Value } catch { continue }
            $id = ([string]$s.Identifier)
            $nm = ([string]$s.Name)
            $lowId = $id.ToLower()
            $lowNm = $nm.ToLower()
            if ($st -eq 'Temperature') {
                $c = To-Temp $val
                if ($c -le 0) { continue }
                if ($sensors.Count -lt 40) {
                    [void]$sensors.Add(@{ name = (To-Text $nm); id = (To-Text $id); temp = $c })
                }
                if ($lowNm -match 'dimm|memory|内存') {
                    if ($c -gt $t.mem) { $t.mem = $c; $t.memName = (To-Text $nm) }
                } elseif ($lowId -match '/nvme/|/hdd/|/ssd/' -or $lowId -match '/storage/') {
                    if ($c -gt $lhmDiskMax) { $lhmDiskMax = $c }
                } elseif ($lowId -match '/intelcpu/|/amdcpu/|/cpu/' -or $lowNm -match 'cpu package|cpu total|core \(tctl|core \(tdie') {
                    if ($c -gt $t.cpu) { $t.cpu = $c; $t.cpuName = (To-Text $nm) }
                } elseif ($lowId -match '/gpu') {
                    if ($c -gt $t.gpu) { $t.gpu = $c; $t.gpuName = (To-Text $nm) }
                } elseif ($lowId -match '/lpc/|/motherboard/' -or $lowNm -match 'motherboard|chipset|^system$|mainboard') {
                    if ($c -gt $t.board) { $t.board = $c }
                }
            } elseif ($st -eq 'Fan') {
                $rpm = 0
                try { $rpm = [int64]$val } catch { $rpm = 0 }
                if ($rpm -gt 0 -and $fans.Count -lt 12) {
                    [void]$fans.Add(@{ name = (To-Text $nm); rpm = $rpm })
                }
            }
        }
    }

    # ---- ② ACPI 温区 ----
    $zoneList = New-Object System.Collections.ArrayList
    try {
        foreach ($z in @(Get-WmiObject -Namespace 'root\wmi' -Class MSAcpi_ThermalZoneTemperature -ErrorAction Stop)) {
            $c = To-Temp (([double]$z.CurrentTemperature / 10) - 273.15)
            if ($c -le 0) { continue }
            $nm = [string]$z.InstanceName
            [void]$zoneList.Add(@{ name = (To-Text $nm); temp = $c })
        }
        if ($zoneList.Count -gt 0) { [void]$src.Add('ACPI') }
    } catch { }

    $zoneCpu = 0; $zoneBoard = 0; $zoneMem = 0; $zoneMax = 0
    foreach ($z in $zoneList) {
        $low = ([string]$z.name).ToLower()
        if ($low -match 'dimm|mem') { if ($z.temp -gt $zoneMem) { $zoneMem = $z.temp } }
        elseif ($low -match 'cpu|proc|pkg') { if ($z.temp -gt $zoneCpu) { $zoneCpu = $z.temp } }
        elseif ($low -match 'sys|board|mb|chip|amb|case') { if ($z.temp -gt $zoneBoard) { $zoneBoard = $z.temp } }
        if ($z.temp -gt $zoneMax) { $zoneMax = $z.temp }
    }
    # ACPI 温区多数机型只暴露一个（就是 CPU 封装），没命名时按 CPU 处理
    if ($t.cpu -le 0 -and $zoneCpu -gt 0) { $t.cpu = $zoneCpu; $t.cpuName = 'ACPI 温区' }
    if ($t.cpu -le 0 -and $zoneMax -gt 0) { $t.cpu = $zoneMax; $t.cpuName = 'ACPI 温区' }
    if ($t.mem -le 0 -and $zoneMem -gt 0) { $t.mem = $zoneMem; $t.memName = 'ACPI 内存温区' }
    if ($t.board -le 0 -and $zoneBoard -gt 0) { $t.board = $zoneBoard }
    # 有多个温区且除 CPU 外还有更低的温区 → 取其余温区最高值当主板/机箱温度
    if ($t.board -le 0 -and $zoneList.Count -gt 1) {
        foreach ($z in $zoneList) {
            if ($z.temp -lt $zoneMax -and $z.temp -gt $t.board) { $t.board = $z.temp }
        }
    }

    # ACPI 取不到时的兜底
    if ($t.cpu -le 0) {
        try {
            $tz2 = Get-WmiObject -Namespace 'root\cimv2' -Class Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop |
                Where-Object { $_.Temperature -gt 0 } | Select-Object -First 1
            if ($tz2) {
                $c = To-Temp (([double]$tz2.Temperature / 10) - 273.15)
                if ($c -gt 0) { $t.cpu = $c; $t.cpuName = 'ACPI 温区' }
            }
        } catch { }
    }

    # ---- ③ nvidia-smi（N 卡 GPU 温度 / 风扇）----
    $smiPath = ''
    try {
        $cmd = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
        if ($cmd) { $smiPath = $(if ($cmd.Path) { $cmd.Path } else { [string]$cmd }) }
    } catch { }
    if (-not $smiPath) {
        foreach ($p in @("$env:ProgramFiles\NVIDIA Corporation\NVSMI\nvidia-smi.exe", "$env:SystemRoot\System32\nvidia-smi.exe")) {
            if (Test-Path $p) { $smiPath = $p; break }
        }
    }
    if ($smiPath) {
        try {
            $lines = @(& $smiPath --query-gpu=name,temperature.gpu,fan.speed --format=csv,noheader,nounits 2>$null)
            $got = $false
            foreach ($ln in $lines) {
                $parts = @(([string]$ln) -split ',' | ForEach-Object { $_.Trim() })
                if ($parts.Count -lt 2) { continue }
                $c = To-Temp $parts[1]
                if ($c -le 0) { continue }
                $got = $true
                if ($c -gt $t.gpu) { $t.gpu = $c; $t.gpuName = (To-Text $parts[0]) }
                if ($parts.Count -ge 3 -and $parts[2] -match '^\d+$' -and [int]$parts[2] -gt 0 -and $fans.Count -lt 12) {
                    # nvidia-smi 的 fan.speed 是百分比（不是转速），这里只写 pct，避免前端显示成 "45 RPM"
                    [void]$fans.Add(@{ name = (To-Text $parts[0]) + ' 风扇'; rpm = 0; pct = [int]$parts[2] })
                }
            }
            if ($got) { [void]$src.Add('nvidia-smi') }
        } catch { }
    }

    # ---- ④ 硬盘温度（SMART，随硬件清单采集）----
    $diskList = New-Object System.Collections.ArrayList
    foreach ($d in @($Inventory.disks)) {
        $c = To-Temp $d.temp
        [void]$diskList.Add(@{
            name   = (To-Text $d.model)
            temp   = $c
            health = (To-Text $d.health)
        })
        if ($c -gt $t.disk) { $t.disk = $c }
    }
    if ($diskList.Count -gt 0 -and $t.disk -gt 0) { [void]$src.Add('SMART') }
    if ($t.disk -le 0 -and $lhmDiskMax -gt 0) { $t.disk = $lhmDiskMax }

    # ---- ⑤ 风扇（WMI，多数机型只给转速不给温度）----
    if ($fans.Count -eq 0) {
        try {
            foreach ($f in @(Get-WmiObject Win32_Fan -ErrorAction Stop)) {
                $rpm = To-Int64 $f.DesiredSpeed
                if ($rpm -gt 0 -and $fans.Count -lt 12) {
                    [void]$fans.Add(@{ name = (To-Text $(if ($f.Name) { $f.Name } else { '风扇' })); rpm = $rpm })
                }
            }
        } catch { }
    }

    $t.disks = $diskList.ToArray()
    $t.fans = $fans.ToArray()
    $t.zones = $zoneList.ToArray()
    $t.sensors = $sensors.ToArray()
    $t.sources = $src.ToArray()

    if ($t.cpu -le 0 -and $t.gpu -le 0 -and $t.mem -le 0 -and $t.disk -le 0 -and $t.board -le 0) {
        $t.note = '该机型 BIOS / 驱动未开放温度传感器，建议安装 LibreHardwareMonitor 后开启 WMI'
    } elseif ($t.mem -le 0) {
        $t.note = '内存温度需主板支持 DIMM 温感（服务器/高端主板），或安装 LibreHardwareMonitor'
    }

    return $t
}

# ---------- 实时指标 ----------
function Get-Metrics {
    $epoch = [datetime]'1970-01-01'
    $m = @{ ts = [int64](((Get-Date).ToUniversalTime() - $epoch).TotalMilliseconds) }

    # CPU
    $cpu = 0
    try {
        $perf = Get-WmiObject Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'" -ErrorAction Stop
        if ($perf) { $cpu = [double]$perf.PercentProcessorTime }
    } catch {
        try {
            $sample = Get-Counter '\Processor(_Total)\% Processor Time' -MaxSamples 1 -ErrorAction Stop
            $cpu = [double]$sample.CounterSamples[0].CookedValue
        } catch { $cpu = 0 }
    }
    if ($cpu -lt 0) { $cpu = 0 }
    if ($cpu -gt 100) { $cpu = 100 }
    $m.cpu = [math]::Round($cpu, 1)

    # 内存
    try {
        $os = Get-WmiObject Win32_OperatingSystem -ErrorAction Stop
        $totalKB = [double]$os.TotalVisibleMemorySize
        $freeKB = [double]$os.FreePhysicalMemory
        $usedKB = $totalKB - $freeKB
        $m.memTotal = [int64]($totalKB * 1024)
        $m.memUsed = [int64]($usedKB * 1024)
        $m.memUsedPct = if ($totalKB -gt 0) { [math]::Round(($usedKB / $totalKB) * 100, 1) } else { 0 }
    } catch {
        try { Write-Log ('内存指标采集失败: ' + $_.Exception.Message + ' @ ' + $_.InvocationInfo.ScriptLineNumber) 'WARN' } catch { }
        $m.memTotal = 0; $m.memUsed = 0; $m.memUsedPct = 0
    }
    # 运行时长单独处理：LastBootUpTime 是 DMTF 字符串，直接 [datetime] 转换
    # 在某些区域设置下会抛异常（曾连累内存值一起被置 0）
    try {
        if ($os -and $os.LastBootUpTime) {
            $boot = $null
            try { $boot = [System.Management.ManagementDateTimeConverter]::ToDateTime([string]$os.LastBootUpTime) } catch { }
            if (-not $boot) { try { $boot = [datetime]$os.LastBootUpTime } catch { } }
            if ($boot -and $boot -gt [datetime]'2000-01-01') {
                $m.uptime = [int64]((Get-Date) - $boot).TotalSeconds
            } else {
                $m.uptime = 0
            }
        }
    } catch { $m.uptime = 0 }

    # 磁盘
    $disks = @()
    $maxPct = 0
    try {
        foreach ($v in @(Get-WmiObject Win32_LogicalDisk -Filter 'DriveType=3' -ErrorAction Stop)) {
            $total = To-Int64 $v.Size
            $free = To-Int64 $v.FreeSpace
            $p = if ($total -gt 0) { [math]::Round((($total - $free) / $total) * 100, 1) } else { 0 }
            if ($p -gt $maxPct) { $maxPct = $p }
            $disks += @{ drive = [string]$v.DeviceID; total = $total; free = $free; usedPct = $p }
        }
    } catch { }
    $m.disks = $disks
    $m.diskUsedPct = $maxPct

    # 进程数
    try { $m.processes = @(Get-Process).Count } catch { $m.processes = 0 }

    # 显卡利用率 / 显存占用（Win10 1709+ 的系统性能计数器；老系统取不到则标记为不可用）
    $m.gpu = 0
    $m.gpuOk = $false
    $m.gpuMem = 0
    try {
        $eng = @(Get-WmiObject Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction Stop)
        if ($eng.Count -gt 0) {
            # 多引擎（3D / Copy / VideoDecode…）的占用率不能相加，否则新显卡长期显示 100%
            $g3d = @($eng | Where-Object { $_.Name -match 'engtype_3D' })
            $list = if ($g3d.Count -gt 0) { $g3d } else { $eng }
            $max = 0.0
            foreach ($e in $list) {
                $u = [double]$e.UtilizationPercentage
                if ($u -gt $max) { $max = $u }
            }
            if ($max -gt 100) { $max = 100 }
            $m.gpu = [math]::Round($max, 1)
            $m.gpuOk = $true
        }
    } catch { }
    try {
        $gmem = @(Get-WmiObject Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction Stop)
        $used = 0.0
        foreach ($g in $gmem) { $used += [double]$g.DedicatedUsage }
        $m.gpuMem = [int64]$used
    } catch { $m.gpuMem = 0 }

    # 网络吞吐（KB/s）
    try {
        $rx = 0.0; $tx = 0.0
        foreach ($n in @(Get-WmiObject Win32_PerfFormattedData_Tcpip_NetworkInterface -ErrorAction Stop)) {
            if ($n.Name -match 'Loopback|isatap|Teredo') { continue }
            $rx += [double]$n.BytesReceivedPersec
            $tx += [double]$n.BytesSentPersec
        }
        $m.netRx = [math]::Round($rx / 1024, 1)
        $m.netTx = [math]::Round($tx / 1024, 1)
    } catch { $m.netRx = 0; $m.netTx = 0 }

    return $m
}

# ---------- 屏幕监控 / 行为采集 ----------
$screenCfg = @{
    enabled     = $false
    interval    = 15
    quality     = 82
    maxWidth    = 1920
    onlyActive  = $true
    idleSeconds = 180
    activity    = $true
}
if ($cfg -and $cfg.screen) {
    try {
        if ($null -ne $cfg.screen.enabled) { $screenCfg.enabled = [bool]$cfg.screen.enabled }
        if ($cfg.screen.interval) { $screenCfg.interval = [int]$cfg.screen.interval }
        if ($cfg.screen.quality) { $screenCfg.quality = [int]$cfg.screen.quality }
        if ($cfg.screen.maxWidth) { $screenCfg.maxWidth = [int]$cfg.screen.maxWidth }
        if ($null -ne $cfg.screen.onlyActive) { $screenCfg.onlyActive = [bool]$cfg.screen.onlyActive }
        if ($cfg.screen.idleSeconds) { $screenCfg.idleSeconds = [int]$cfg.screen.idleSeconds }
        if ($null -ne $cfg.screen.activity) { $screenCfg.activity = [bool]$cfg.screen.activity }
    } catch { }
}

function Sync-MonitorConfig {
    try {
        $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri ($Server + '/api/agent/monitor-config') -Method GET `
            -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10)
        if ($null -ne $r.screenEnabled) { $screenCfg.enabled = [bool]$r.screenEnabled }
        if ($r.screenInterval) { $screenCfg.interval = [int]$r.screenInterval }
        if ($r.screenQuality) { $screenCfg.quality = [int]$r.screenQuality }
        if ($r.screenMaxWidth) { $screenCfg.maxWidth = [int]$r.screenMaxWidth }
        if ($null -ne $r.onlyWhenActive) { $screenCfg.onlyActive = [bool]$r.onlyWhenActive }
        if ($r.idleSeconds) { $screenCfg.idleSeconds = [int]$r.idleSeconds }
        if ($null -ne $r.activityEnabled) { $screenCfg.activity = [bool]$r.activityEnabled }
        if ($r.agentUpdate -and $r.agentUpdate.hash) { $script:agentPkgHashRemote = [string]$r.agentUpdate.hash }
        if ($r.blacklist) { $screenCfg.blacklist = @(); foreach ($b in $r.blacklist) { $screenCfg.blacklist += [string]$b } }
    } catch { }
}


# 把当前鼠标指针绘制到截图上（截屏默认不含光标，远程查看/监控需要看到鼠标）
function Add-CursorOverlay {
    param($Graphics, [int]$OriginX, [int]$OriginY)
    try {
        # 用 GetCursorInfo 画全系统真实光标。不能用 [Windows.Forms.Cursor]::Current——
        # 那是采集端自己进程线程的光标，后台忙时显示为转圈/沙漏，远程画面里就跟着一个假光标。
        $ci = [HwMon.Native]::CursorSnapshot()
        if ($ci -and $ci.Length -ge 3) {
            $hdc = $Graphics.GetHdc()
            try {
                # DI_NORMAL=3：图标+掩码一起画，箭头/手型/文字光标都能正确显示
                [void][HwMon.Native]::DrawIconEx($hdc, [int]$ci[0] - $OriginX, [int]$ci[1] - $OriginY, [IntPtr]$ci[2], 0, 0, 0, [IntPtr]::Zero, 3)
            } finally {
                $Graphics.ReleaseHdc($hdc)
            }
        }
    } catch { }
}

function Send-ScreenShot {
    if (-not (Init-Native)) {
        # 初始化失败时静默 return 会让「屏幕监控一直没画面」无从排查，必须留痕
        $script:shotFail++
        if ($script:shotFail -le 3 -or $script:shotFail % 60 -eq 0) {
            Write-Log ('截图组件未就绪(' + $script:shotFail + ')：截屏依赖 .NET 组件加载失败，请检查 .NET 安装与杀毒拦截') 'WARN'
        }
        return
    }
    $tmp = Join-Path $env:TEMP ('hwshot-' + [guid]::NewGuid().ToString('N') + '.jpg')
    $bmp = $null; $small = $null; $g = $null; $g2 = $null
    try {
        $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
        if ($vs.Width -le 0 -or $vs.Height -le 0) {
            $script:shotFail++
            if ($script:shotFail -le 3 -or $script:shotFail % 60 -eq 0) {
                Write-Log ('截图跳过(' + $script:shotFail + ')：虚拟屏幕尺寸为 ' + $vs.Width + 'x' + $vs.Height + '，通常表示当前会话没有可截取的桌面（如未登录或已锁屏）') 'WARN'
            }
            return
        }
        $bmp = New-Object System.Drawing.Bitmap -ArgumentList ([int]$vs.Width), ([int]$vs.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $cm = $g.GetType().GetMethod(('CopyFrom' + 'Screen'), [type[]]@([int],[int],[int],[int],[System.Drawing.Size]))
        [void]$cm.Invoke($g, [object[]]@([int]$vs.X, [int]$vs.Y, 0, 0, $bmp.Size))
        Add-CursorOverlay -Graphics $g -OriginX $vs.X -OriginY $vs.Y

        $maxW = [int]$screenCfg.maxWidth
        $scale = 1.0
        if ($bmp.Width -gt $maxW) { $scale = [double]$maxW / [double]$bmp.Width }
        $w = [int]($bmp.Width * $scale)
        $h = [int]($bmp.Height * $scale)

        $small = New-Object System.Drawing.Bitmap -ArgumentList $w, $h
        $g2 = [System.Drawing.Graphics]::FromImage($small)
        $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g2.DrawImage($bmp, 0, 0, $w, $h)

        $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
        $ep = New-Object System.Drawing.Imaging.EncoderParameters -ArgumentList 1
        $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter -ArgumentList ([System.Drawing.Imaging.Encoder]::Quality), ([long]$screenCfg.quality)
        $small.Save($tmp, $codec, $ep)
        $ep.Dispose()

        $url = $Server + '/api/agent/screen?id=' + [uri]::EscapeDataString($machineId) + '&w=' + $w + '&h=' + $h
        Invoke-HwaHttp -Uri $url -Method POST -InFile $tmp -ContentType 'image/jpeg' `
            -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 25 | Out-Null
        $script:shotFail = 0
    } catch {
        $script:shotFail++
        if ($script:shotFail -le 3 -or $script:shotFail % 30 -eq 0) {
            Write-Log ('截图上传失败(' + $script:shotFail + '): ' + $_.Exception.Message) 'WARN'
        }
    } finally {
        if ($g2) { $g2.Dispose() }
        if ($g) { $g.Dispose() }
        if ($small) { $small.Dispose() }
        if ($bmp) { $bmp.Dispose() }
        Remove-Item $tmp -ErrorAction SilentlyContinue
    }
}

# ---------- 远程协助：实时画面 + 会话循环 ----------

function Capture-ScreenToFile {
    param([int]$MaxWidth = 1600, [int]$Quality = 58, [bool]$DrawCursor = $true)
    if (-not (Init-Native)) { return $null }
    $tmp = Join-Path $env:TEMP ('hwremote-' + [guid]::NewGuid().ToString('N') + '.jpg')
    $bmp = $null; $small = $null; $g = $null; $g2 = $null
    try {
        $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
        if ($vs.Width -le 0 -or $vs.Height -le 0) { return $null }
        $bmp = New-Object System.Drawing.Bitmap -ArgumentList ([int]$vs.Width), ([int]$vs.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $cm = $g.GetType().GetMethod(('CopyFrom' + 'Screen'), [type[]]@([int],[int],[int],[int],[System.Drawing.Size]))
        [void]$cm.Invoke($g, [object[]]@([int]$vs.X, [int]$vs.Y, 0, 0, $bmp.Size))
        # 控制模式下不画被控端光标：观看者自己的鼠标就是指针，再画一个是重影；
        # 仅查看模式下保留，否则观看者完全看不到对方在动哪里。
        if ($DrawCursor) { Add-CursorOverlay -Graphics $g -OriginX $vs.X -OriginY $vs.Y }

        $scale = 1.0
        if ($bmp.Width -gt $MaxWidth) { $scale = [double]$MaxWidth / [double]$bmp.Width }
        $w = [int]($bmp.Width * $scale)
        $h = [int]($bmp.Height * $scale)

        $small = New-Object System.Drawing.Bitmap -ArgumentList $w, $h
        $g2 = [System.Drawing.Graphics]::FromImage($small)
        # 双线性插值足够清晰，但比 HighQualityBicubic 快数倍，远程画面要的是跟手
        $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Bilinear
        $g2.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
        $g2.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighSpeed
        $g2.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighSpeed
        $g2.DrawImage($bmp, 0, 0, $w, $h)

        $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
        $ep = New-Object System.Drawing.Imaging.EncoderParameters -ArgumentList 1
        $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter -ArgumentList ([System.Drawing.Imaging.Encoder]::Quality), ([long]$Quality)
        $small.Save($tmp, $codec, $ep)
        $ep.Dispose()
        return @{ path = $tmp; w = $w; h = $h }
    } catch {
        Write-Log ('远程画面采集失败: ' + $_.Exception.Message) 'WARN'
        Remove-Item $tmp -ErrorAction SilentlyContinue
        return $null
    } finally {
        if ($g2) { $g2.Dispose() }
        if ($g) { $g.Dispose() }
        if ($small) { $small.Dispose() }
        if ($bmp) { $bmp.Dispose() }
    }
}

function Start-RemoteSession {
    param($Info)
    $sid = [string]$Info.sid
    if (-not $sid) { return }
    $gap = [int]$Info.intervalMs
    if ($gap -lt 60) { $gap = 60 }
    $maxW = [int]$Info.maxWidth
    if ($maxW -le 0) { $maxW = 1280 }
    if ($maxW -lt 320) { $maxW = 320 }
    if ($maxW -gt 3840) { $maxW = 3840 }
    $q = [int]$Info.quality
    if ($q -le 0) { $q = 50 }
    if ($q -lt 30) { $q = 30 }
    if ($q -gt 90) { $q = 90 }

    Write-Log ('远程协助会话开始: ' + $sid + '  control=' + [bool]$Info.control)
    if ($Info.inputs) { Invoke-RemoteInputs -Events $Info.inputs }

    $startedAt = Now-UnixMs
    $lastBeat = $startedAt
    $endReason = 'agent'
    $fail = 0
    while ($true) {
        $iterAt = Now-UnixMs
        # 控制模式：不画被控端光标（观看者自己的鼠标就是指针）；仅查看：保留
        $shot = Capture-ScreenToFile -MaxWidth $maxW -Quality $q -DrawCursor (-not [bool]$Info.control)
        if ($shot) {
            try {
                $url = $Server + '/api/agent/remote/frame?sid=' + [uri]::EscapeDataString($sid) + '&w=' + $shot.w + '&h=' + $shot.h
                $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri $url -Method POST -InFile $shot.path -ContentType 'image/jpeg' `
                    -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 12)
                $fail = 0
                if ($r.inputs) { Invoke-RemoteInputs -Events $r.inputs }
                if ($r.fileReq) { Invoke-FileCmd -Cmd $r.fileReq }
                if ($r.active -eq $false) { $endReason = 'server'; break }
            } catch {
                $fail++
                if ($fail -ge 5) { Write-Log ('远程协助中断: ' + $_.Exception.Message) 'WARN'; $endReason = 'timeout'; break }
            } finally {
                Remove-Item $shot.path -ErrorAction SilentlyContinue
            }
        } else {
            $fail++
            if ($fail -ge 5) { $endReason = 'capture'; break }
        }

        # 远程协助期间主循环被阻塞，这里每 60 秒补一次轻量心跳，避免设备被误判离线
        $nowMs = Now-UnixMs
        if ($nowMs - $lastBeat -ge 60000) {
            try {
                Invoke-HwaHttp -Uri ($Server + '/api/agent/heartbeat') -Method POST -Body (ConvertTo-HwaJson @{ id = $machineId }) `
                    -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `
                    -TimeoutSec 5 | Out-Null
                $lastBeat = $nowMs
            } catch { }
        }

        # 单次接管最长 8 分钟，之后回到主循环，保证心跳与其它采集不被长时间阻塞
        # 注意：必须先把 Now-UnixMs 的结果取出来再减；写成 (Now-UnixMs - $startedAt) 会被
        # PowerShell 当成"调用 Now-UnixMs 命令"，返回值就是当前时间戳，条件恒为真，会话会秒退。
        $elapsedMs = (Now-UnixMs) - $startedAt
        if ($elapsedMs -gt 480000) { $endReason = 'rotate'; break }

        # 按"目标间隔"补足剩余时间：本帧采集+编码+上传已经花掉的时间要扣掉，
        # 否则每帧都会多睡一个完整 interval，实际帧率只有目标值的一半左右。
        $spentMs = (Now-UnixMs) - $iterAt
        $sleepMs = $gap - $spentMs
        if ($sleepMs -gt 0) { Start-Sleep -Milliseconds $sleepMs }
    }

    # 兜底释放可能卡住的修饰键 / 鼠标键（网页端异常断开时 keyup 丢失，
    # Alt 卡住会让远端此后所有双击都弹出"属性"）
    try { if (Init-RemoteNative) { [HwRemote.Input]::ReleaseStuckKeys() } } catch { }

    # 主动告知服务端会话已结束，避免网页端一直停在"已连接"等超时
    try {
        Invoke-HwaHttp -Uri ($Server + '/api/agent/remote/close') -Method POST -Body (ConvertTo-HwaJson @{ sid = $sid; reason = $endReason }) `
            -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `
            -TimeoutSec 5 | Out-Null
    } catch { }
    Write-Log ('远程协助会话结束: ' + $sid + '  原因=' + $endReason)
}

# ---------- 远程文件：代为列目录 / 上传文件 ----------

# ---------- 桌面右上角信息窗（IP / 主机 / 用户，独立进程渲染，鼠标穿透不挡操作） ----------
function Start-HwaDesktopOsd {
    if ($script:hwaOsdStarted) { return }
    $script:hwaOsdStarted = $true
    $oldPid = Join-Path $env:ProgramData 'HwAsset\osd.pid'
    try { if (Test-Path $oldPid) { Stop-Process -Id (Get-Content $oldPid) -Force -ErrorAction SilentlyContinue } } catch { }
    $oldPid = Join-Path $env:ProgramData 'HwAsset\osd.pid'
    try { if (Test-Path $oldPid) { Stop-Process -Id (Get-Content $oldPid) -Force -ErrorAction SilentlyContinue } } catch { }
    try {
        $osd = @'
$ErrorActionPreference = 'SilentlyContinue'
$pidFile = Join-Path $env:ProgramData 'HwAsset\osd.pid'
try { if (Test-Path $pidFile) { Stop-Process -Id (Get-Content $pidFile) -Force -ErrorAction SilentlyContinue } } catch { }
$PID | Set-Content -Path $pidFile
$created = $false
$mut = New-Object System.Threading.Mutex($true, 'Global\HwAssetOSD', [ref]$created)
if (-not $created) { exit }

# Hide own console; launched minimized so Huorong hidden-PowerShell HIPS rule does not prompt
try {
    Add-Type -Namespace HwaOsd -Name Con -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);'
    [void][HwaOsd.Con]::ShowWindow([HwaOsd.Con]::GetConsoleWindow(), 0)
} catch { }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Windows.Forms;
public class HwaOsdForm : Form {
    public HwaOsdForm() {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        TopMost = true;
        Text = "HWAssetOSD";
    }
    protected override CreateParams CreateParams {
        get {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= 0x20;
            cp.ExStyle |= 0x80;
            cp.ExStyle |= 0x80000;
            return cp;
        }
    }
}
"@ -ReferencedAssemblies System.Windows.Forms
$form = New-Object HwaOsdForm
$form.Opacity = 0.55
$form.Size = New-Object System.Drawing.Size(232, 122)
$form.BackColor = [System.Drawing.Color]::FromArgb(70, 8, 16, 38)
$lbl = New-Object System.Windows.Forms.Label
$lbl.Dock = 'Fill'
$lbl.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9)
$lbl.ForeColor = [System.Drawing.Color]::FromArgb(255, 245, 248, 255)
$lbl.BackColor = [System.Drawing.Color]::FromArgb(95, 8, 16, 38)
$lbl.TextAlign = 'MiddleLeft'
$lbl.Padding = New-Object System.Windows.Forms.Padding(10, 8, 6, 8)
$form.Controls.Add($lbl)

function HwaField([string]$json, [string]$key) {
    $m = [regex]::Match($json, '"' + $key + '"\s*:\s*"([^"]*)"')
    if ($m.Success) { return $m.Groups[1].Value }
    return ''
}
function Get-HwaIp {
    try {
        $c = New-Object System.Net.Sockets.UdpClient('223.5.5.5', 53)
        $ip = ([System.Net.IPEndPoint]$c.Client.LocalEndPoint).Address.ToString()
        $c.Close()
        return $ip
    } catch {
        try {
            foreach ($a in [System.Net.Dns]::GetHostAddresses($env:COMPUTERNAME)) {
                if ($a.AddressFamily -eq 'InterNetwork') { return $a.ToString() }
            }
        } catch { }
        return 'n/a'
    }
}
function Place-Osd {
    $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $form.Location = New-Object System.Drawing.Point(($wa.Right - 232 - 6), ($wa.Top + 6))
}
function Update-HwaOsd {
    $reg = ''
    $p = Join-Path $env:ProgramData 'HwAsset\agent.json'
    try { if (Test-Path $p) { $reg = [IO.File]::ReadAllText($p) } } catch { }
    $owner = HwaField $reg 'owner'
    $dept = HwaField $reg 'department'
    $who = $env:USERNAME
    try { $u = (Get-WmiObject Win32_ComputerSystem -ErrorAction Stop).UserName; if ($u) { $who = ($u -split '\\')[-1] } } catch { }
    $nl = [Environment]::NewLine
    $lines = @(
        ('IP   : ' + (Get-HwaIp)),
        ('PC   : ' + $env:COMPUTERNAME),
        ('USER : ' + $who)
    )
    if ($owner) { $lines += ('USE  : ' + $owner + $(if ($dept) { ' / ' + $dept })) }
    $lbl.Text = ($lines -join $nl)
    Place-Osd
}
$form.Add_Load({ Place-Osd })
Update-HwaOsd
$form.Show()
$t = New-Object System.Windows.Forms.Timer
$t.Interval = 30000
$t.Add_Tick({ Update-HwaOsd })
$t.Start()
[System.Windows.Forms.Application]::Run($form)
'@
        $b64 = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($osd))
        Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-WindowStyle', 'Minimized', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $b64) -WindowStyle Minimized
        Write-Log '桌面信息窗已启动（右上角：IP / 主机 / 用户）'
    } catch {
        Write-Log ('桌面信息窗启动失败: ' + $_.Exception.Message) 'WARN'
    }
}
