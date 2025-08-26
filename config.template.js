// Configuration template - copy to config.js and fill in your values
module.exports = {
  server: {
    port: process.env.PORT || 3000,
    nodeEnv: process.env.NODE_ENV || 'development'
  },
  session: {
    secret: process.env.SESSION_SECRET || 'your-super-secret-session-key-here'
  },
  azure: {
    clientID: process.env.AZURE_CLIENT_ID || 'your-azure-client-id',
    clientSecret: process.env.AZURE_CLIENT_SECRET || 'your-azure-client-secret',
    tenantID: process.env.AZURE_TENANT_ID || 'your-azure-tenant-id',
    redirectURI: process.env.AZURE_REDIRECT_URI || 'http://localhost:3000/auth/callback',
    scope: ['profile', 'offline_access', 'user.read']
  },
  databricks: {
    host: process.env.DATABRICKS_HOST || 'https://adb-1234567890123456.78.azuredatabricks.net',
    token: process.env.DATABRICKS_TOKEN || 'your-databricks-personal-access-token',
    genieSpaceId: process.env.DATABRICKS_GENIE_SPACE_ID || 'your-genie-space-id',
    // Dashboard embedding configuration (workspaceId is automatically derived from host)
    dashboardId: process.env.DATABRICKS_DASHBOARD_ID || 'example-dashboard-id-here-replace-with-yours'
  },
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100
  }
};
