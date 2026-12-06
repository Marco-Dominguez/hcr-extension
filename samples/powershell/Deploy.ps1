<#
  Despliegue de ejemplo en PowerShell: funciones y una clase.
#>
[CmdletBinding()]
param([string]$Environment = 'staging')

class Release {
    [string]$Version
    [string]$Environment

    Release([string]$version, [string]$environment) {
        $this.Version = $version
        $this.Environment = $environment
    }

    [string] Describe() {
        return "$($this.Version) -> $($this.Environment)"
    }

    [void] Publish() {
        Write-Log "Publicando $($this.Describe())"
    }
}

function Write-Log {
    param([string]$Message)
    Write-Host "[$(Get-Date -Format HH:mm:ss)] $Message"
}

function Get-CurrentVersion {
    (Get-Content package.json | ConvertFrom-Json).version
}

function Invoke-Build {
    Write-Log 'Compilando'
    npm run build
}

function Invoke-Deploy {
    param([string]$Target)
    Invoke-Build
    $release = [Release]::new((Get-CurrentVersion), $Target)
    $release.Publish()
}

Invoke-Deploy -Target $Environment
