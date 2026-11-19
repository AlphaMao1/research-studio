param(
    [Parameter(Mandatory = $true)]
    [string]$Topic
)

$ErrorActionPreference = 'Stop'
$datePrefix = Get-Date -Format 'yyyyMMdd'
$safeTopic = ($Topic -replace '[^A-Za-z0-9_\-\u4e00-\u9fa5]', '-')
$branchName = "showcase/$datePrefix-$safeTopic"
$repoRoot = Split-Path -Parent $PSScriptRoot
$worktreesRoot = Join-Path (Split-Path -Parent $repoRoot) 'research-studio-showcases'
$targetPath = Join-Path $worktreesRoot "$datePrefix-$safeTopic"

New-Item -ItemType Directory -Force -Path $worktreesRoot | Out-Null
git -C $repoRoot worktree add -b $branchName $targetPath main
Write-Host "Created isolated showcase worktree:"
Write-Host "  Branch : $branchName"
Write-Host "  Path   : $targetPath"
Write-Host "Reminder: Showcase features stay isolated from 'main'. Tag after publishing content."
