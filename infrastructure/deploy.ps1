# End-to-end deployment: artifacts stack, backend package, app stack, secrets, migrations + seed,
# frontend upload, CloudFront invalidation and smoke checks. Re-runnable (idempotent).
# Requires: AWS CLI authenticated, Node 20+, backend/.env (Sandbox keys) and frontend/.env.
param(
  [string]$Region = 'us-west-2',
  [string]$Log = "$env:TEMP\checkout-deploy.log"
)
$root = Split-Path $PSScriptRoot -Parent
"=== deploy start $(Get-Date -Format s)" | Out-File -Encoding utf8 $Log

function Write-Log([string]$Message) { "$(Get-Date -Format HH:mm:ss) $Message" | Out-File -Append -Encoding utf8 $Log }
function Invoke-Step([string]$Name, [scriptblock]$Block) {
  Write-Log "--> $Name"
  $output = & $Block 2>&1 | ForEach-Object { "$_" }
  if ($LASTEXITCODE -ne 0) {
    $output | Select-Object -Last 25 | Out-File -Append -Encoding utf8 $Log
    Write-Log "FAILED: $Name"
    exit 1
  }
  return $output
}
function Get-Output([string]$Stack, [string]$Key) {
  aws cloudformation describe-stacks --region $Region --stack-name $Stack --query "Stacks[0].Outputs[?OutputKey=='$Key'].OutputValue" --output text
}

# 1. Artifacts bucket
Invoke-Step 'artifacts stack' { aws cloudformation deploy --region $Region --stack-name checkout-artifacts --template-file "$root\infrastructure\artifacts.yml" --no-fail-on-empty-changeset } | Out-Null
$artifacts = Get-Output 'checkout-artifacts' 'BucketName'
Write-Log "artifacts bucket: $artifacts"

# 2. Backend package (Lambda, Linux x86_64 Prisma engine)
Set-Location "$root\backend"
if (-not (Test-Path 'node_modules\@aws-sdk\client-secrets-manager')) {
  Invoke-Step 'install aws sdk (types only, provided by Lambda runtime)' { npm.cmd install -D --no-audit --no-fund '@aws-sdk/client-secrets-manager@3' } | Out-Null
}
# Regenerate only when the Linux engine is missing (a running local API locks the Windows engine file).
if (-not (Get-ChildItem 'node_modules\.prisma\client' -Filter '*rhel-openssl-3.0.x*' -ErrorAction SilentlyContinue)) {
  Invoke-Step 'prisma generate' { npx.cmd prisma generate } | Out-Null
}
Invoke-Step 'backend build' { npm.cmd run build } | Out-Null
$stage = Join-Path $env:TEMP 'checkout-lambda'
Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $stage | Out-Null
Copy-Item dist "$stage\dist" -Recurse
Copy-Item package.json, package-lock.json $stage
New-Item -ItemType Directory -Path "$stage\prisma" | Out-Null
Copy-Item prisma\migrations "$stage\prisma\migrations" -Recurse
Push-Location $stage
Invoke-Step 'production dependencies' { npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund } | Out-Null
Pop-Location
Copy-Item node_modules\.prisma "$stage\node_modules\.prisma" -Recurse -Force
Get-ChildItem "$stage\node_modules\.prisma\client" -Filter '*windows*' | Remove-Item -Force
if (-not (Get-ChildItem "$stage\node_modules\.prisma\client" -Filter '*rhel-openssl-3.0.x*')) { Write-Log 'FAILED: Linux Prisma engine missing'; exit 1 }
$key = "backend-$(Get-Date -Format yyyyMMddHHmmss).zip"
$zip = Join-Path $env:TEMP $key
Push-Location $stage
Invoke-Step 'zip package' { tar.exe -a -c -f $zip dist node_modules prisma package.json } | Out-Null
Pop-Location
Write-Log ("package size MB: " + [math]::Round((Get-Item $zip).Length / 1MB, 1))
Invoke-Step 'upload package' { aws s3 cp $zip "s3://$artifacts/$key" --region $Region --only-show-errors } | Out-Null

# 3. Application stack (RDS and CloudFront take ~15-20 minutes the first time)
$apiUrlLine = Get-Content "$root\backend\.env" | Where-Object { $_ -match '^PAYMENT_API_URL=' } | Select-Object -First 1
$paymentUri = [Uri]($apiUrlLine.Substring($apiUrlLine.IndexOf('=') + 1).Trim())
$paymentOrigin = "$($paymentUri.Scheme)://$($paymentUri.Host)"
$status = aws cloudformation describe-stacks --region $Region --stack-name checkout-app --query 'Stacks[0].StackStatus' --output text 2>$null
if ($status -eq 'ROLLBACK_IN_PROGRESS') {
  Invoke-Step 'wait for previous rollback' { aws cloudformation wait stack-rollback-complete --region $Region --stack-name checkout-app } | Out-Null
  $status = 'ROLLBACK_COMPLETE'
}
if ($status -eq 'ROLLBACK_COMPLETE') {
  # A failed first creation cannot be updated; it holds no data, so it is removed before retrying.
  Invoke-Step 'delete failed stack' { aws cloudformation delete-stack --region $Region --stack-name checkout-app } | Out-Null
  Invoke-Step 'wait for delete' { aws cloudformation wait stack-delete-complete --region $Region --stack-name checkout-app } | Out-Null
}
Invoke-Step 'app stack' {
  aws cloudformation deploy --region $Region --stack-name checkout-app --template-file "$root\infrastructure\app.yml" `
    --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset `
    --parameter-overrides "ArtifactsBucket=$artifacts" "CodeKey=$key" "PaymentApiOrigin=$paymentOrigin"
} | Out-Null
$domain = Get-Output 'checkout-app' 'CloudFrontDomain'
$distributionId = Get-Output 'checkout-app' 'DistributionId'
$frontendBucket = Get-Output 'checkout-app' 'FrontendBucketName'
$appSecret = Get-Output 'checkout-app' 'AppSecretArn'
$migrateFn = Get-Output 'checkout-app' 'MigrateFunctionName'
Write-Log "site: https://$domain"

# 4. Application secret (values never printed)
$values = @{ CORS_ORIGINS = "https://$domain" }
Get-Content "$root\backend\.env" | Where-Object { $_ -match '^PAYMENT_[A-Z_]+=' } | ForEach-Object {
  $i = $_.IndexOf('='); $values[$_.Substring(0, $i)] = $_.Substring($i + 1).Trim()
}
$secretFile = Join-Path $env:TEMP 'checkout-app-secret.json'
[IO.File]::WriteAllText($secretFile, ($values | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
Invoke-Step 'app secret' { aws secretsmanager put-secret-value --region $Region --secret-id $appSecret --secret-string "file://$secretFile" } | Out-Null
Remove-Item $secretFile -Force
Write-Log "app secret keys: $(($values.Keys | Sort-Object) -join ', ')"

# 5. Migrations + seed (inside the VPC)
$migrateOut = Join-Path $env:TEMP 'checkout-migrate.json'
Invoke-Step 'migrate + seed' { aws lambda invoke --region $Region --function-name $migrateFn --cli-binary-format raw-in-base64-out --payload '{}' $migrateOut } | Out-Null
Write-Log ("migrate result: " + (Get-Content $migrateOut -Raw))

# 6. Frontend
Set-Location "$root\frontend"
Invoke-Step 'frontend build' { npm.cmd run build } | Out-Null
Invoke-Step 'upload assets' { aws s3 sync dist/assets "s3://$frontendBucket/assets" --region $Region --delete --only-show-errors --cache-control 'public,max-age=31536000,immutable' } | Out-Null
Invoke-Step 'upload site' { aws s3 sync dist "s3://$frontendBucket" --region $Region --delete --only-show-errors --exclude 'assets/*' --cache-control 'public,max-age=300' } | Out-Null
Invoke-Step 'invalidate cdn' { aws cloudfront create-invalidation --distribution-id $distributionId --paths '/*' } | Out-Null

# 7. Smoke checks through CloudFront
try {
  $health = Invoke-RestMethod "https://$domain/api/health" -TimeoutSec 60
  $products = Invoke-RestMethod "https://$domain/api/products" -TimeoutSec 30
  Write-Log ("health: " + ($health | ConvertTo-Json -Compress) + " | products: " + @($products).Count)
  $page = Invoke-WebRequest "https://$domain/" -UseBasicParsing -TimeoutSec 30
  Write-Log ("frontend: HTTP $($page.StatusCode) csp=" + [bool]$page.Headers['Content-Security-Policy'] + " hsts=" + [bool]$page.Headers['Strict-Transport-Security'])
} catch {
  Write-Log "smoke check failed: $($_.Exception.Message)"
}
Write-Log "=== deploy done: https://$domain"
