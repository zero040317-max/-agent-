$base = "http://localhost:8080"
$outDir = Join-Path $PSScriptRoot "out"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function New-Session([string]$title) {
  $body = @{ title = $title } | ConvertTo-Json
  return (Invoke-RestMethod -Uri "$base/api/sessions" -Method Post -ContentType "application/json" -Body $body).session
}

function Send-Message([string]$id, [string]$content) {
  $body = @{ content = $content } | ConvertTo-Json
  Invoke-RestMethod -Uri "$base/api/sessions/$id/messages" -Method Post -ContentType "application/json" -Body $body | Out-Null
}

function Wait-Idle([string]$id) {
  do {
    Start-Sleep -Seconds 3
    $detail = Invoke-RestMethod -Uri "$base/api/sessions/$id"
  } while ($detail.session.status -eq "running")
  return $detail
}

function Save-Detail([string]$id, [string]$name) {
  $detail = Invoke-RestMethod -Uri "$base/api/sessions/$id"
  $detail | ConvertTo-Json -Depth 8 | Set-Content -Path (Join-Path $outDir "$name.json") -Encoding UTF8
}

$code = New-Session "Code demo"
Send-Message $code.id "Build a small tool named markdown2html.js in the current directory. It should read a Markdown file and write an HTML file, and also create a README.md documenting usage."
Wait-Idle $code.id
Send-Message $code.id "Add a --title argument to markdown2html.js to set the HTML page title."
Wait-Idle $code.id
Save-Detail $code.id "code-task"

$doc = New-Session "Document demo"
$material = Join-Path $PSScriptRoot "materials/会议纪要.txt"
curl.exe -s -X POST -F "files=@$material" "$base/api/sessions/$($doc.id)/upload" | Out-Null
Send-Message $doc.id "Analyze the uploaded meeting notes, extract key conclusions, action items and risks, and write a structured report to meeting-report.md."
Wait-Idle $doc.id
Save-Detail $doc.id "doc-task"

Write-Host "Demo finished. Details saved to $outDir"
