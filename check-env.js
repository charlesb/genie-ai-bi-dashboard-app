#!/usr/bin/env node

/**
 * Environment Configuration Checker
 * 
 * This script validates that all required environment variables are set
 * before starting the application.
 */

require('dotenv').config();

const requiredVars = [
  'AZURE_CLIENT_ID',
  'AZURE_CLIENT_SECRET',
  'AZURE_TENANT_ID',
  'AZURE_REDIRECT_URI',
  'DATABRICKS_HOST',
  'DATABRICKS_TOKEN',
  'DATABRICKS_GENIE_SPACE_ID',
  'SESSION_SECRET'
];

const optionalVars = [
  'PORT',
  'NODE_ENV',
  'RATE_LIMIT_WINDOW_MS',
  'RATE_LIMIT_MAX_REQUESTS'
];

console.log('🔍 Checking environment configuration...\n');

let hasErrors = false;

// Check required variables
console.log('📋 Required Environment Variables:');
requiredVars.forEach(varName => {
  const value = process.env[varName];
  if (!value) {
    console.log(`❌ ${varName}: Missing`);
    hasErrors = true;
  } else {
    // Mask sensitive values
    const displayValue = varName.includes('SECRET') || varName.includes('TOKEN') 
      ? '*'.repeat(8) + value.slice(-4)
      : value;
    console.log(`✅ ${varName}: ${displayValue}`);
  }
});

console.log('\n📋 Optional Environment Variables:');
optionalVars.forEach(varName => {
  const value = process.env[varName];
  if (value) {
    console.log(`✅ ${varName}: ${value}`);
  } else {
    console.log(`⚪ ${varName}: Using default`);
  }
});

// Validate specific formats
console.log('\n🔍 Validation Checks:');

// Check Azure Redirect URI format
const redirectUri = process.env.AZURE_REDIRECT_URI;
if (redirectUri) {
  if (!redirectUri.includes('/auth/callback')) {
    console.log('⚠️  AZURE_REDIRECT_URI should end with /auth/callback');
  } else {
    console.log('✅ AZURE_REDIRECT_URI format is correct');
  }
}

// Check Databricks Host format
const databricksHost = process.env.DATABRICKS_HOST;
if (databricksHost) {
  if (!databricksHost.startsWith('https://')) {
    console.log('⚠️  DATABRICKS_HOST should start with https://');
  } else {
    console.log('✅ DATABRICKS_HOST format is correct');
  }
}

// Check if GUIDs look valid (basic check)
const azureClientId = process.env.AZURE_CLIENT_ID;
const azureTenantId = process.env.AZURE_TENANT_ID;

const guidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

if (azureClientId && !guidRegex.test(azureClientId)) {
  console.log('⚠️  AZURE_CLIENT_ID does not appear to be a valid GUID');
} else if (azureClientId) {
  console.log('✅ AZURE_CLIENT_ID format is valid');
}

if (azureTenantId && !guidRegex.test(azureTenantId)) {
  console.log('⚠️  AZURE_TENANT_ID does not appear to be a valid GUID');
} else if (azureTenantId) {
  console.log('✅ AZURE_TENANT_ID format is valid');
}

console.log('\n' + '='.repeat(60));

if (hasErrors) {
  console.log('❌ Configuration has errors. Please check your .env file.');
  console.log('\n💡 Tips:');
  console.log('  - Copy config.template.js to config.js and fill in values');
  console.log('  - Create a .env file in the project root');
  console.log('  - Check the README.md for detailed setup instructions');
  process.exit(1);
} else {
  console.log('✅ All required environment variables are configured!');
  console.log('🚀 You can now run: npm start');
  process.exit(0);
}
