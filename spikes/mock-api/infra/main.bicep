// Milestone 0 spike: Entra-protected mock order API on Azure Functions Flex Consumption.
// Authentication is enforced at the platform edge (App Service Authentication); the function code uses no keys.
targetScope = 'resourceGroup'

@description('Short environment name used in resource names.')
param envName string = 'dev'
param location string = resourceGroup().location
@description('Client ID of the mock API app registration (token audience).')
param apiAppId string
@description('Client IDs allowed to call the API (e.g. GitHub OIDC identity, Copilot connector client).')
param allowedClientIds array

var suffix = uniqueString(resourceGroup().id)
var tags = { owner: 'dl-demolab', purpose: 'milestone0-spike', env: envName }

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'dldemolab${suffix}'
  location: location
  tags: tags
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: { minimumTlsVersion: 'TLS1_2', allowBlobPublicAccess: false, supportsHttpsTrafficOnly: true }
}

resource blob 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = { parent: storage, name: 'default' }
resource deployContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = { parent: blob, name: 'deploy' }

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'dl-demolab-${envName}-logs'
  location: location
  tags: tags
  properties: { sku: { name: 'PerGB2018' }, retentionInDays: 30 }
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'dl-demolab-${envName}-ai'
  location: location
  tags: tags
  kind: 'web'
  properties: { Application_Type: 'web', WorkspaceResourceId: logs.id }
}

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'dl-demolab-${envName}-plan'
  location: location
  tags: tags
  sku: { tier: 'FlexConsumption', name: 'FC1' }
  kind: 'functionapp'
  properties: { reserved: true }
}

// Spike limitation: storage is reached with a connection string held in Azure app settings (never in the repo).
// Milestone 2 hardening: managed identity + data-plane role assigned by an administrator during bootstrap.
var storageConn = 'DefaultEndpointsProtocol=https;AccountName=${storage.name};EndpointSuffix=${environment().suffixes.storage};AccountKey=${storage.listKeys().keys[0].value}'

resource app 'Microsoft.Web/sites@2024-04-01' = {
  name: 'dl-demolab-${envName}-orders-${suffix}'
  location: location
  tags: tags
  kind: 'functionapp,linux'
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}deploy'
          authentication: { type: 'StorageAccountConnectionString', storageAccountConnectionStringName: 'DEPLOYMENT_STORAGE_CONNECTION_STRING' }
        }
      }
      scaleAndConcurrency: { maximumInstanceCount: 40, instanceMemoryMB: 2048 }
      runtime: { name: 'node', version: '22' }
    }
    siteConfig: {
      minTlsVersion: '1.2'
      appSettings: [
        { name: 'AzureWebJobsStorage', value: storageConn }
        { name: 'DEPLOYMENT_STORAGE_CONNECTION_STRING', value: storageConn }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: insights.properties.ConnectionString }
      ]
    }
  }
}

resource auth 'Microsoft.Web/sites/config@2024-04-01' = {
  parent: app
  name: 'authsettingsV2'
  properties: {
    platform: { enabled: true }
    globalValidation: { requireAuthentication: true, unauthenticatedClientAction: 'Return401' }
    identityProviders: {
      azureActiveDirectory: {
        enabled: true
        registration: {
          clientId: apiAppId
          openIdIssuer: '${environment().authentication.loginEndpoint}${tenant().tenantId}/v2.0'
        }
        validation: {
          allowedAudiences: [ 'api://${apiAppId}', apiAppId ]
          defaultAuthorizationPolicy: { allowedApplications: allowedClientIds }
        }
      }
    }
    login: { tokenStore: { enabled: false } }
  }
}

output functionAppName string = app.name
output baseUrl string = 'https://${app.properties.defaultHostName}'
