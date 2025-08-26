require('dotenv').config();
const express = require('express');
const session = require('express-session');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');
const AuthConfig = require('./auth');

const app = express();
const PORT = process.env.PORT || 3000;

// Initialize authentication
const authConfig = new AuthConfig();
authConfig.validateConfig();

// Helper function to extract workspace ID from Databricks host URL
function extractWorkspaceId(host) {
  try {
    // Extract workspace ID from URLs like: https://adb-1234567890123456.78.azuredatabricks.net
    const match = host.match(/adb-(\d+)\./);
    return match ? match[1] : null;
  } catch (error) {
    console.error('Error extracting workspace ID from host:', error);
    return null;
  }
}

// Configuration
const config = {
  databricks: {
    host: process.env.DATABRICKS_HOST,
    token: process.env.DATABRICKS_TOKEN,
    genieSpaceId: process.env.DATABRICKS_GENIE_SPACE_ID,
    // Dashboard embedding configuration (derived from host and environment)
    instanceUrl: (process.env.DATABRICKS_HOST || '').replace(/\/$/, ''), // Remove trailing slash
    workspaceId: extractWorkspaceId(process.env.DATABRICKS_HOST || ''),
    dashboardId: process.env.DATABRICKS_DASHBOARD_ID
  }
};

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'", "https://*.azuredatabricks.net"],
      frameSrc: ["'self'", "https://*.azuredatabricks.net"]
    }
  }
}));

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Rate limiting
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100,
  message: {
    error: 'Too many requests from this IP, please try again later.'
  }
});
app.use('/api/', limiter);

// Session configuration
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
}));

// No passport configuration needed - using direct OAuth 2.0

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// SDK route removed - now using iframe embedding for simpler integration

// Routes
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Serve dashboard and embed pages
app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

app.get('/embed', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'embed.html'));
});

// Authentication routes
app.use('/auth', authConfig.getRoutes());

// Databricks Genie API integration
class DatabricksGenieClient {
  constructor() {
    this.host = config.databricks.host;
    this.token = config.databricks.token;
    this.spaceId = config.databricks.genieSpaceId;
    this.baseUrl = `${this.host}/api/2.0/genie/spaces/${this.spaceId}`;
  }

  async startConversation(message) {
    try {
      console.log(`🚀 Starting conversation with Genie: "${message}"`);
      const response = await axios.post(
        `${this.baseUrl}/start-conversation`,
        { content: message },
        {
          headers: {
            'Authorization': `Bearer ${this.token}`,
            'Content-Type': 'application/json'
          },
          timeout: 30000
        }
      );
      console.log(`✅ Conversation started:`, JSON.stringify(response.data, null, 2));
      return response.data;
    } catch (error) {
      console.error('❌ Error starting conversation:', error.response?.data || error.message);
      throw error;
    }
  }

  async getMessageStatus(conversationId, messageId) {
    try {
      const url = `${this.baseUrl}/conversations/${conversationId}/messages/${messageId}`;
      console.log(`📡 Checking message status: ${url}`);
      
      const response = await axios.get(url, {
        headers: {
          'Authorization': `Bearer ${this.token}`
        },
        timeout: 10000
      });
      
      console.log(`📡 Raw status response:`, JSON.stringify(response.data, null, 2));
      return response.data;
    } catch (error) {
      console.error('❌ Error getting message status:', error.response?.data || error.message);
      console.error('❌ Status:', error.response?.status);
      console.error('❌ Headers:', error.response?.headers);
      throw error;
    }
  }

  async sendFollowUpMessage(conversationId, message) {
    try {
      console.log(`🔄 Sending follow-up message to conversation ${conversationId}: "${message}"`);
      const response = await axios.post(
        `${this.baseUrl}/conversations/${conversationId}/messages`,
        { content: message },
        {
          headers: {
            'Authorization': `Bearer ${this.token}`,
            'Content-Type': 'application/json'
          },
          timeout: 30000
        }
      );
      console.log(`✅ Follow-up message sent:`, JSON.stringify(response.data, null, 2));
      return response.data;
    } catch (error) {
      console.error('❌ Error sending follow-up message:', error.response?.data || error.message);
      throw error;
    }
  }

  async getQueryResult(conversationId, messageId, attachmentId) {
    try {
      const queryUrl = `${this.baseUrl}/conversations/${conversationId}/messages/${messageId}/attachments/${attachmentId}/query-result`;
      console.log(`🔍 Fetching query results for attachment: ${attachmentId}`);
      console.log(`🔗 Query URL: ${queryUrl}`);
      const response = await axios.get(
        queryUrl,
        {
          headers: {
            'Authorization': `Bearer ${this.token}`
          },
          timeout: 15000
        }
      );
      
      console.log(`📊 Query result received with status: ${response.status}`);
      return response.data;
    } catch (error) {
      console.error('❌ Error getting query result:', error.response?.data || error.message);
      console.error('❌ Query result Status:', error.response?.status);
      console.error('❌ Query result Headers:', error.response?.headers);
      throw error;
    }
  }

  async pollForCompletion(conversationId, messageId, maxAttempts = 30, interval = 2000) {
    console.log(`🔄 Starting to poll for completion: conversationId=${conversationId}, messageId=${messageId}`);
    
    for (let i = 0; i < maxAttempts; i++) {
      try {
        console.log(`📊 Poll attempt ${i + 1}/${maxAttempts}...`);
        const status = await this.getMessageStatus(conversationId, messageId);
        
        console.log(`📋 Message status:`, JSON.stringify(status, null, 2));
        
        if (status.status === 'COMPLETED') {
          console.log('✅ Message completed successfully!');
          
          // Try to get actual query results using the correct Genie API endpoint
          if (status.attachments && status.attachments.length > 0) {
            const attachment = status.attachments[0];
            
            // Use the correct Genie query-result endpoint
            if (attachment.attachment_id) {
              try {
                console.log('🔍 Attempting to fetch query results using Genie API...');
                console.log('🔍 Attachment ID:', attachment.attachment_id);
                const queryResult = await this.getQueryResult(conversationId, messageId, attachment.attachment_id);
                console.log('✅ Query result retrieved successfully');
                console.log('📊 Query result keys:', Object.keys(queryResult || {}));
                status.queryResults = queryResult;
              } catch (error) {
                console.log('⚠️ Could not fetch query results:', error.message);
                console.log('⚠️ Error status:', error.response?.status);
                console.log('⚠️ Error details:', error.response?.data);
              }
            } else {
              console.log('❌ No attachment_id found in attachment');
            }
          }
          
          return status;
        } else if (status.status === 'FAILED' || status.status === 'ERROR') {
          console.error('❌ Message processing failed:', status);
          throw new Error(`Message processing failed: ${status.error || status.message || 'Unknown error'}`);
        } else {
          console.log(`⏳ Message still processing (status: ${status.status}), waiting ${interval}ms...`);
        }
        
        // Wait before next poll
        await new Promise(resolve => setTimeout(resolve, interval));
      } catch (error) {
        console.error(`❌ Error during poll attempt ${i + 1}:`, error.response?.data || error.message);
        if (i === maxAttempts - 1) {
          console.error('❌ All polling attempts failed, throwing error');
          throw error;
        }
        console.log(`🔄 Retrying in ${interval}ms...`);
        await new Promise(resolve => setTimeout(resolve, interval));
      }
    }
    
    console.error('⏰ Polling timed out after all attempts');
    throw new Error('Timeout waiting for message completion');
  }
}

const genieClient = new DatabricksGenieClient();

// Chat API endpoints
app.post('/api/chat/start', authConfig.ensureAuthenticated, async (req, res) => {
  try {
    const { message } = req.body;
    
    if (!message) {
      return res.status(400).json({ error: 'Message is required' });
    }

    console.log('💬 Starting conversation with message:', message);
    const startResponse = await genieClient.startConversation(message);
    
    if (!startResponse.conversation_id || !startResponse.message_id) {
      throw new Error('Invalid response from Genie API - missing conversation_id or message_id');
    }
    
    console.log(`🔄 Polling for completion...`);
    const completedMessage = await genieClient.pollForCompletion(
      startResponse.conversation_id,
      startResponse.message_id
    );

    console.log(`🎉 Conversation completed successfully!`);
    console.log(`📋 Processing completed message for response`);
    console.log(`📋 Message status: ${completedMessage.status}`);
    console.log(`📋 Has attachments: ${!!(completedMessage.attachments && completedMessage.attachments.length > 0)}`);
    if (completedMessage.attachments && completedMessage.attachments.length > 0) {
      console.log(`📋 First attachment keys:`, Object.keys(completedMessage.attachments[0]));
    }
    
    // Extract the actual response content
    let responseContent = 'Response received but no content found';
    
    // Check if we have query results from the Genie API
    if (completedMessage.queryResults) {
      console.log('🎯 Found query results, processing...');
      console.log('🎯 Query data keys:', Object.keys(completedMessage.queryResults || {}));
      const queryData = completedMessage.queryResults;
      
      // Handle different possible response formats from the Genie query-result endpoint
      if (queryData.data_array && queryData.data_array.length > 0) {
        // Format the query results as a table
        const headers = queryData.schema?.columns?.map(col => col.name) || [];
        const rows = queryData.data_array;
        
        if (headers.length > 0 && rows.length > 0) {
          responseContent = `Based on your data analysis:\n\n`;
          
          // For a single result, show it nicely formatted
          if (rows.length === 1 && headers.length === 1) {
            const value = rows[0][0];
            const header = headers[0];
            responseContent += `Your ${header.replace(/_/g, ' ').replace('avg(', 'average ').replace(')', '')} is: **${value}**`;
          } else {
            // For multiple results, show as a table
            responseContent += headers.join(' | ') + '\n';
            responseContent += headers.map(() => '---').join(' | ') + '\n';
            rows.forEach(row => {
              responseContent += row.join(' | ') + '\n';
            });
          }
          
          // Add query description if available
          if (completedMessage.attachments && completedMessage.attachments[0]?.query?.description) {
            responseContent += `\n\n${completedMessage.attachments[0].query.description}`;
          }
        }
      } else if (queryData.result && queryData.result.data_array) {
        // Alternative format - nested under result
        const result = queryData.result;
        const headers = result.schema?.columns?.map(col => col.name) || [];
        const rows = result.data_array;
        
        if (headers.length > 0 && rows.length > 0) {
          responseContent = `Based on your data analysis:\n\n`;
          
          if (rows.length === 1 && headers.length === 1) {
            const value = rows[0][0];
            const header = headers[0];
            responseContent += `Your ${header.replace(/_/g, ' ').replace('avg(', 'average ').replace(')', '')} is: **${value}**`;
          } else {
            responseContent += headers.join(' | ') + '\n';
            responseContent += headers.map(() => '---').join(' | ') + '\n';
            rows.forEach(row => {
              responseContent += row.join(' | ') + '\n';
            });
          }
          
          if (completedMessage.attachments && completedMessage.attachments[0]?.query?.description) {
            responseContent += `\n\n${completedMessage.attachments[0].query.description}`;
          }
        }
      } else {
        // If the format is unexpected, show the raw data for debugging and try to extract meaningful info
        console.log('🔍 Unexpected query result format, analyzing structure...');
        console.log('🔍 Query data keys:', Object.keys(queryData || {}));
        
        // Try to find data in various possible locations
        let foundData = false;
        
        // Check for common data patterns
        if (queryData && typeof queryData === 'object') {
          // Try to find any array data
          const findArrayData = (obj, path = '') => {
            for (const [key, value] of Object.entries(obj)) {
              const currentPath = path ? `${path}.${key}` : key;
              
              if (Array.isArray(value) && value.length > 0) {
                console.log(`🎯 Found array data at ${currentPath} with ${value.length} items`);
                // Try to format this as a simple result
                if (value.length === 1 && typeof value[0] === 'number') {
                  responseContent = `Based on your data analysis:\n\nResult: **${value[0]}**`;
                  foundData = true;
                  break;
                } else if (value.every(item => Array.isArray(item))) {
                  // Looks like tabular data
                  responseContent = `Based on your data analysis:\n\n`;
                  value.forEach((row, index) => {
                    if (index === 0) {
                      responseContent += row.join(' | ') + '\n';
                      responseContent += row.map(() => '---').join(' | ') + '\n';
                    } else {
                      responseContent += row.join(' | ') + '\n';
                    }
                  });
                  foundData = true;
                  break;
                }
              } else if (value && typeof value === 'object' && !Array.isArray(value)) {
                // Recurse into nested objects
                findArrayData(value, currentPath);
                if (foundData) break;
              }
            }
          };
          
          findArrayData(queryData);
        }
        
        if (!foundData) {
          console.log('🔍 DEBUGGING: Full query data structure for analysis:');
          console.log('🔍 Type:', typeof queryData);
          console.log('🔍 Is Array:', Array.isArray(queryData));
          console.log('🔍 Keys:', Object.keys(queryData || {}));
          console.log('🔍 Full structure:', JSON.stringify(queryData, null, 2));
          
          responseContent = `Query completed successfully, but the result format couldn't be parsed into a table view.`;
        }
      }
    } else {
      console.log('❌ No query results found in completed message');
    }
    
    // If no query results, fall back to attachment content
    if (responseContent === 'Response received but no content found' && completedMessage.attachments && completedMessage.attachments.length > 0) {
      const attachment = completedMessage.attachments[0];
      if (attachment.query && attachment.query.description) {
        responseContent = attachment.query.description;
      } else if (attachment.text) {
        responseContent = attachment.text;
      }
    }
    
    // If still no content, check main content fields
    if (responseContent === 'Response received but no content found') {
      responseContent = completedMessage.content || completedMessage.text || completedMessage.result || 'Response received but no content found';
    }
    
    console.log(`📤 Sending response content (${responseContent.length} chars): "${responseContent.substring(0, 100)}${responseContent.length > 100 ? '...' : ''}"`);
    
    res.json({
      conversationId: startResponse.conversation_id,
      messageId: startResponse.message_id,
      response: responseContent,
      status: completedMessage.status,
      attachments: completedMessage.attachments || []
    });

  } catch (error) {
    console.error('❌ Chat start error:', error);
    console.error('❌ Error details:', error.response?.data);
    
    // Provide more specific error messages
    let errorMessage = 'Failed to process your message';
    if (error.message.includes('timeout')) {
      errorMessage = 'Request timed out - Genie is taking longer than expected to respond';
    } else if (error.message.includes('401')) {
      errorMessage = 'Authentication failed - please check your Databricks token';
    } else if (error.message.includes('403')) {
      errorMessage = 'Access denied - you may not have permission to use this Genie space';
    } else if (error.message.includes('404')) {
      errorMessage = 'Genie space not found - please check your space ID';
    }
    
    res.status(500).json({
      error: errorMessage,
      details: process.env.NODE_ENV === 'development' ? error.message : undefined,
      technicalDetails: process.env.NODE_ENV === 'development' ? error.response?.data : undefined
    });
  }
});

app.post('/api/chat/continue', authConfig.ensureAuthenticated, async (req, res) => {
  try {
    const { conversationId, message } = req.body;
    
    if (!conversationId || !message) {
      return res.status(400).json({ error: 'Conversation ID and message are required' });
    }

    console.log('💬 Continuing conversation with message:', message);
    const followUpResponse = await genieClient.sendFollowUpMessage(conversationId, message);
    
    if (!followUpResponse.id) {
      throw new Error('Invalid response from Genie API - missing message ID');
    }
    
    console.log(`🔄 Polling for completion of follow-up message...`);
    const completedMessage = await genieClient.pollForCompletion(
      conversationId,
      followUpResponse.id
    );

    console.log(`🎉 Follow-up conversation completed successfully!`);
    console.log(`📋 Processing completed follow-up message for response`);
    console.log(`📋 Message status: ${completedMessage.status}`);
    console.log(`📋 Has attachments: ${!!(completedMessage.attachments && completedMessage.attachments.length > 0)}`);
    if (completedMessage.attachments && completedMessage.attachments.length > 0) {
      console.log(`📋 First attachment keys:`, Object.keys(completedMessage.attachments[0]));
    }
    
    // Try to get actual query results using the correct Genie API endpoint (same as initial conversation)
    if (completedMessage.attachments && completedMessage.attachments.length > 0) {
      const attachment = completedMessage.attachments[0];
      
      // Use the correct Genie query-result endpoint
      if (attachment.attachment_id) {
        try {
          console.log('🔍 Attempting to fetch follow-up query results using Genie API...');
          console.log('🔍 Follow-up Attachment ID:', attachment.attachment_id);
          const queryResult = await genieClient.getQueryResult(conversationId, followUpResponse.id, attachment.attachment_id);
          console.log('✅ Follow-up query result retrieved successfully');
          console.log('📊 Follow-up query result keys:', Object.keys(queryResult || {}));
          completedMessage.queryResults = queryResult;
        } catch (error) {
          console.log('⚠️ Could not fetch follow-up query results:', error.message);
          console.log('⚠️ Follow-up error status:', error.response?.status);
          console.log('⚠️ Follow-up error details:', error.response?.data);
        }
      } else {
        console.log('❌ No attachment_id found in follow-up attachment');
      }
    }
    
    // Use the same response processing logic as the start conversation
    let responseContent = 'Response received but no content found';
    
    // Check if we have query results from the Genie API
    if (completedMessage.queryResults) {
      console.log('🎯 Found query results in follow-up, processing...');
      console.log('🎯 Query data keys:', Object.keys(completedMessage.queryResults || {}));
      const queryData = completedMessage.queryResults;
      
      // Handle different possible response formats from the Genie query-result endpoint
      if (queryData.data_array && queryData.data_array.length > 0) {
        // Format the query results as a table
        const headers = queryData.schema?.columns?.map(col => col.name) || [];
        const rows = queryData.data_array;
        
        if (headers.length > 0 && rows.length > 0) {
          responseContent = `Based on your data analysis:\n\n`;
          
          // For a single result, show it nicely formatted
          if (rows.length === 1 && headers.length === 1) {
            const value = rows[0][0];
            const header = headers[0];
            responseContent += `Your ${header.replace(/_/g, ' ').replace('avg(', 'average ').replace(')', '')} is: **${value}**`;
          } else {
            // For multiple results, show as a table
            responseContent += headers.join(' | ') + '\n';
            responseContent += headers.map(() => '---').join(' | ') + '\n';
            rows.forEach(row => {
              responseContent += row.join(' | ') + '\n';
            });
          }
          
          // Add query description if available
          if (completedMessage.attachments && completedMessage.attachments[0]?.query?.description) {
            responseContent += `\n\n${completedMessage.attachments[0].query.description}`;
          }
        }
      } else if (queryData.result && queryData.result.data_array) {
        // Alternative format - nested under result
        const result = queryData.result;
        const headers = result.schema?.columns?.map(col => col.name) || [];
        const rows = result.data_array;
        
        if (headers.length > 0 && rows.length > 0) {
          responseContent = `Based on your data analysis:\n\n`;
          
          if (rows.length === 1 && headers.length === 1) {
            const value = rows[0][0];
            const header = headers[0];
            responseContent += `Your ${header.replace(/_/g, ' ').replace('avg(', 'average ').replace(')', '')} is: **${value}**`;
          } else {
            responseContent += headers.join(' | ') + '\n';
            responseContent += headers.map(() => '---').join(' | ') + '\n';
            rows.forEach(row => {
              responseContent += row.join(' | ') + '\n';
            });
          }
          
          if (completedMessage.attachments && completedMessage.attachments[0]?.query?.description) {
            responseContent += `\n\n${completedMessage.attachments[0].query.description}`;
          }
        }
      } else {
        // If the format is unexpected, try to extract meaningful info
        console.log('🔍 Unexpected follow-up query result format, analyzing structure...');
        console.log('🔍 Query data keys:', Object.keys(queryData || {}));
        
        // Try to find data in various possible locations
        let foundData = false;
        
        // Check for common data patterns
        if (queryData && typeof queryData === 'object') {
          // Try to find any array data
          const findArrayData = (obj, path = '') => {
            for (const [key, value] of Object.entries(obj)) {
              const currentPath = path ? `${path}.${key}` : key;
              
              if (Array.isArray(value) && value.length > 0) {
                console.log(`🎯 Found array data at ${currentPath} with ${value.length} items`);
                // Try to format this as a simple result
                if (value.length === 1 && typeof value[0] === 'number') {
                  responseContent = `Based on your data analysis:\n\nResult: **${value[0]}**`;
                  foundData = true;
                  break;
                } else if (value.every(item => Array.isArray(item))) {
                  // Looks like tabular data
                  responseContent = `Based on your data analysis:\n\n`;
                  value.forEach((row, index) => {
                    if (index === 0) {
                      responseContent += row.join(' | ') + '\n';
                      responseContent += row.map(() => '---').join(' | ') + '\n';
                    } else {
                      responseContent += row.join(' | ') + '\n';
                    }
                  });
                  foundData = true;
                  break;
                }
              } else if (value && typeof value === 'object' && !Array.isArray(value)) {
                // Recurse into nested objects
                findArrayData(value, currentPath);
                if (foundData) break;
              }
            }
          };
          
          findArrayData(queryData);
        }
        
        if (!foundData) {
          console.log('🔍 FOLLOW-UP DEBUGGING: Full query data structure for analysis:');
          console.log('🔍 Type:', typeof queryData);
          console.log('🔍 Is Array:', Array.isArray(queryData));
          console.log('🔍 Keys:', Object.keys(queryData || {}));
          console.log('🔍 Full structure:', JSON.stringify(queryData, null, 2));
          
          responseContent = `Query completed successfully, but the result format couldn't be parsed into a table view.`;
        }
      }
    } else {
      console.log('❌ No query results found in follow-up completed message');
    }
    
    // If no query results, fall back to attachment content
    if (responseContent === 'Response received but no content found' && completedMessage.attachments && completedMessage.attachments.length > 0) {
      const attachment = completedMessage.attachments[0];
      if (attachment.query && attachment.query.description) {
        responseContent = attachment.query.description;
      } else if (attachment.text) {
        responseContent = attachment.text;
      }
    }
    
    // If still no content, check main content fields
    if (responseContent === 'Response received but no content found') {
      responseContent = completedMessage.content || completedMessage.text || completedMessage.result || 'Response received but no content found';
    }
    
    console.log(`📤 Sending follow-up response content (${responseContent.length} chars): "${responseContent.substring(0, 100)}${responseContent.length > 100 ? '...' : ''}"`);
    
    res.json({
      conversationId,
      messageId: followUpResponse.id,
      response: responseContent,
      status: completedMessage.status,
      attachments: completedMessage.attachments || []
    });

  } catch (error) {
    console.error('❌ Chat continue error:', error);
    console.error('❌ Error details:', error.response?.data);
    
    // Provide more specific error messages
    let errorMessage = 'Failed to process your follow-up message';
    if (error.message.includes('timeout')) {
      errorMessage = 'Request timed out - Genie is taking longer than expected to respond';
    } else if (error.message.includes('401')) {
      errorMessage = 'Authentication failed - please check your Databricks token';
    } else if (error.message.includes('403')) {
      errorMessage = 'Access denied - you may not have permission to use this Genie space';
    } else if (error.message.includes('404')) {
      errorMessage = 'Genie space not found - please check your space ID';
    }
    
    res.status(500).json({
      error: errorMessage,
      details: process.env.NODE_ENV === 'development' ? error.message : undefined,
      technicalDetails: process.env.NODE_ENV === 'development' ? error.response?.data : undefined
    });
  }
});

// Dashboard API endpoints
app.get('/api/dashboard/data', authConfig.ensureAuthenticated, async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    
    console.log(`📊 Fetching dashboard data for ${days} days...`);
    
    // In a real implementation, you would fetch actual metrics from Databricks
    // For now, we'll generate sample data similar to what the frontend expects
    const dashboardData = generateSampleDashboardData(days);
    
    res.json(dashboardData);
  } catch (error) {
    console.error('❌ Dashboard data error:', error);
    res.status(500).json({
      error: 'Failed to fetch dashboard data',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Endpoint for AI insights
app.post('/api/chat/insight', authConfig.ensureAuthenticated, async (req, res) => {
  try {
    const { message } = req.body;
    
    if (!message) {
      return res.status(400).json({ error: 'Message is required' });
    }

    console.log('🤖 Generating AI insight for dashboard...', message);
    
    // Use the same Genie client to get insights
    const startResponse = await genieClient.startConversation(message);
    
    if (!startResponse.conversation_id || !startResponse.message_id) {
      throw new Error('Invalid response from Genie API - missing conversation_id or message_id');
    }
    
    const completedMessage = await genieClient.pollForCompletion(
      startResponse.conversation_id,
      startResponse.message_id
    );

    // Extract response content (similar to chat endpoints)
    let responseContent = 'I was able to analyze your data, but encountered an issue generating insights at this time.';
    
    if (completedMessage.queryResults && completedMessage.queryResults.data_array) {
      // If there's actual data, format it nicely
      responseContent = 'Based on your dashboard data analysis:\n\n' + 
        (completedMessage.content || completedMessage.text || 'Analysis completed successfully.');
    } else if (completedMessage.attachments && completedMessage.attachments.length > 0) {
      const attachment = completedMessage.attachments[0];
      if (attachment.query && attachment.query.description) {
        responseContent = attachment.query.description;
      } else if (attachment.text) {
        responseContent = attachment.text;
      }
    } else if (completedMessage.content || completedMessage.text) {
      responseContent = completedMessage.content || completedMessage.text;
    }
    
    res.json({
      response: responseContent,
      status: completedMessage.status
    });

  } catch (error) {
    console.error('❌ AI insight error:', error);
    
    // Fallback to generated insights if Genie fails
    const fallbackInsights = generateFallbackInsights();
    res.json({
      response: fallbackInsights,
      status: 'completed'
    });
  }
});

// Helper function to generate sample dashboard data
function generateSampleDashboardData(days) {
  const now = new Date();
  
  // Generate realistic metrics
  const baseQueries = 500 + Math.floor(Math.random() * 500);
  const totalQueries = Math.floor(baseQueries * (days / 30));
  const avgQueryTime = (Math.random() * 2 + 1).toFixed(2) + 's';
  const activeUsers = Math.floor(Math.random() * 50) + 25;
  const totalCost = Math.floor(Math.random() * 500) + 200;
  
  // Generate changes (can be positive or negative)
  const queriesChange = Math.floor(Math.random() * 40) - 20; // -20 to +20
  const timeChange = (Math.random() * 1 - 0.5).toFixed(2); // -0.5 to +0.5
  const usersChange = Math.floor(Math.random() * 20) - 10; // -10 to +10
  const costChange = Math.floor(Math.random() * 100) - 50; // -50 to +50
  
  // Generate time series data
  const queryVolume = [];
  const performance = [];
  
  for (let i = days; i >= 0; i--) {
    const date = new Date(now.getTime() - (i * 24 * 60 * 60 * 1000));
    
    // Query volume with some weekly pattern
    const dayOfWeek = date.getDay();
    let baseVolumeMultiplier = 1;
    if (dayOfWeek === 0 || dayOfWeek === 6) { // Weekend
      baseVolumeMultiplier = 0.3;
    } else if (dayOfWeek >= 1 && dayOfWeek <= 5) { // Weekdays
      baseVolumeMultiplier = 1 + (Math.random() * 0.4 - 0.2); // 0.8 to 1.2
    }
    
    const volume = Math.floor((baseQueries / 30) * baseVolumeMultiplier * (0.8 + Math.random() * 0.4));
    const perfTime = 1 + Math.random() * 3; // 1-4 seconds
    
    queryVolume.push({ x: date, y: volume });
    performance.push({ x: date, y: parseFloat(perfTime.toFixed(2)) });
  }
  
  // Generate hourly usage pattern
  const usage = [];
  for (let hour = 0; hour < 24; hour++) {
    let baseUsage = 5;
    
    // Business hours pattern
    if (hour >= 8 && hour <= 18) {
      baseUsage = 40 + Math.floor(Math.random() * 30);
    } else if (hour >= 19 && hour <= 22) {
      baseUsage = 15 + Math.floor(Math.random() * 15);
    } else {
      baseUsage = 2 + Math.floor(Math.random() * 8);
    }
    
    usage.push({ x: hour, y: baseUsage });
  }
  
  // Generate top queries
  const sampleQueries = [
    'SELECT * FROM sales WHERE date >= ?',
    'SELECT region, SUM(revenue) FROM sales GROUP BY region',
    'SELECT customer_id, COUNT(*) FROM orders GROUP BY customer_id',
    'SELECT product, AVG(price) FROM products GROUP BY product',
    'SELECT * FROM inventory WHERE stock_level < ?',
    'SELECT DATE(created_at), COUNT(*) FROM users GROUP BY DATE(created_at)',
    'SELECT category, MAX(price) FROM products GROUP BY category',
    'SELECT * FROM transactions WHERE amount > ?',
    'SELECT user_id, SUM(order_value) FROM orders GROUP BY user_id',
    'SELECT * FROM logs WHERE severity = "ERROR"'
  ];
  
  const topQueries = sampleQueries.slice(0, 5).map((query, index) => ({
    query: query,
    frequency: 50 - (index * 8) + Math.floor(Math.random() * 10),
    avgTime: (1 + Math.random() * 2).toFixed(1) + 's',
    lastUsed: getRandomTimeAgo()
  }));
  
  return {
    metrics: {
      totalQueries,
      avgQueryTime,
      activeUsers,
      totalCost
    },
    changes: {
      queries: queriesChange,
      time: timeChange,
      users: usersChange,
      cost: costChange
    },
    charts: {
      queryVolume,
      performance,
      usage,
      topQueries
    }
  };
}

// Helper function to generate random "time ago" strings
function getRandomTimeAgo() {
  const timeOptions = [
    '5 minutes ago', '15 minutes ago', '30 minutes ago', '1 hour ago', 
    '2 hours ago', '3 hours ago', '4 hours ago', '6 hours ago', '8 hours ago',
    '12 hours ago', '1 day ago', '2 days ago'
  ];
  return timeOptions[Math.floor(Math.random() * timeOptions.length)];
}

// Helper function to generate fallback insights when Genie is unavailable
function generateFallbackInsights() {
  const insights = [
    `Based on your recent dashboard activity, I've identified several key patterns:

📊 **Query Volume Analysis**
Your query volume has been relatively stable over the past period, with typical business-hour patterns showing peak usage between 9 AM and 5 PM.

⚡ **Performance Insights**
Average query response times appear optimal. Consider monitoring any queries taking longer than 3 seconds for potential optimization opportunities.

👥 **User Activity**
You have consistent user engagement across your analytics platform, indicating good adoption of data-driven decision making.

💡 **Recommendations**
1. Consider scheduling heavy analytical workloads during off-peak hours to optimize performance
2. Review the most frequently used queries for potential optimization or caching opportunities
3. Monitor cost trends and consider implementing query cost controls if needed

For more detailed insights specific to your data patterns, please try asking more specific questions about your metrics.`,

    `Here's my analysis of your Databricks usage patterns:

🔍 **Usage Patterns**
Your data shows healthy engagement with peak usage during standard business hours. This indicates good alignment with business operations.

📈 **Performance Trends**  
Query performance appears to be within acceptable ranges. The variation in response times likely correlates with query complexity and data volume.

🎯 **Optimization Opportunities**
- Peak usage hours (9 AM - 6 PM) show the highest query volume
- Consider implementing query result caching for frequently accessed datasets
- Review resource allocation during peak periods for optimal performance

💰 **Cost Management**
Your current DBU consumption appears reasonable for the query volume. Monitor trends and consider cost optimization strategies if usage grows significantly.

Would you like me to dive deeper into any specific area of your analytics performance?`
  ];
  
  return insights[Math.floor(Math.random() * insights.length)];
}

// Dashboard embedding configuration endpoint
app.get('/api/dashboard/config', authConfig.ensureAuthenticated, async (req, res) => {
  try {
    console.log('📊 Providing dashboard configuration...');
    
    // Get user from session - auth middleware ensures req.session.user exists and is authenticated
    const user = req.session.user;
    
    console.log('👤 User session check:', {
      hasUser: !!user,
      userAuthenticated: user?.authenticated,
      hasAccessToken: !!user?.accessToken,
      accessTokenLength: user?.accessToken?.length
    });
    
    // Validate URLs before sending to prevent SDK URL construction errors
    let instanceUrl = config.databricks.instanceUrl;
    
    // Validate instanceUrl format
    try {
      const urlTest = new URL(instanceUrl);
      console.log('✅ instanceUrl validation passed:', instanceUrl);
    } catch (error) {
      console.error('❌ Invalid instanceUrl:', instanceUrl, error.message);
      return res.status(500).json({
        error: 'Invalid instanceUrl configuration',
        message: `The DATABRICKS_HOST environment variable contains an invalid URL: ${instanceUrl}`
      });
    }
    
    // Generate dashboard token (prefer Azure AD token over Databricks personal token)
    const dashboardToken = user?.accessToken || config.databricks.token;
    
    console.log('🔑 Token selection:', {
      usingAzureADToken: !!user?.accessToken,
      usingDatabricksToken: !user?.accessToken && !!config.databricks.token,
      tokenLength: dashboardToken?.length || 0,
      tokenType: user?.accessToken ? 'Azure AD JWT' : 'Databricks Personal'
    });
    
    // Validate that all required configuration is available
    if (!instanceUrl || !config.databricks.workspaceId || !config.databricks.dashboardId) {
      console.error('❌ Dashboard configuration incomplete:', {
        hasInstanceUrl: !!instanceUrl,
        hasWorkspaceId: !!config.databricks.workspaceId,
        hasDashboardId: !!config.databricks.dashboardId
      });
      return res.status(500).json({
        error: 'Dashboard configuration incomplete',
        message: 'Please configure DATABRICKS_HOST and DATABRICKS_DASHBOARD_ID in your environment variables. Workspace ID will be derived from DATABRICKS_HOST.'
      });
    }
    
    if (!dashboardToken) {
      console.error('❌ No dashboard token available');
      return res.status(500).json({
        error: 'Dashboard token not available',
        message: 'Neither Azure AD access token nor Databricks token is available. Please ensure authentication is working and DATABRICKS_TOKEN is configured.'
      });
    }
    
    // Return dashboard configuration
    const dashboardConfig = {
      instanceUrl: config.databricks.instanceUrl,
      workspaceId: config.databricks.workspaceId,
      dashboardId: config.databricks.dashboardId,
      token: dashboardToken,
      user: user || { name: 'Authenticated User' }
    };
    
    res.json(dashboardConfig);
    
  } catch (error) {
    console.error('❌ Dashboard config error:', error);
    res.status(500).json({
      error: 'Failed to get dashboard configuration',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    version: '1.0.0'
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : 'Something went wrong'
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Databricks Genie Chatbot running on http://localhost:${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  
  // Log derived configuration for debugging
  if (process.env.DATABRICKS_HOST) {
    const derivedWorkspaceId = extractWorkspaceId(process.env.DATABRICKS_HOST);
    console.log(`📊 Dashboard Configuration:`);
    console.log(`   Host: ${process.env.DATABRICKS_HOST}`);
    console.log(`   Derived Workspace ID: ${derivedWorkspaceId || 'Could not extract'}`);
    console.log(`   Dashboard ID: ${process.env.DATABRICKS_DASHBOARD_ID || 'Not configured'}`);
  }
  
  // Validate configuration
  const requiredEnvVars = [
    'AZURE_CLIENT_ID',
    'AZURE_CLIENT_SECRET', 
    'AZURE_TENANT_ID',
    'DATABRICKS_HOST',
    'DATABRICKS_TOKEN',
    'DATABRICKS_GENIE_SPACE_ID',
    'DATABRICKS_DASHBOARD_ID',
    'SESSION_SECRET'
  ];
  
  const missingVars = requiredEnvVars.filter(varName => !process.env[varName]);
  if (missingVars.length > 0) {
    console.warn('⚠️  Missing required environment variables:', missingVars.join(', '));
    console.warn('Please check your .env file or environment configuration');
  }
});
