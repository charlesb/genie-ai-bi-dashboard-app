const express = require('express');
const axios = require('axios');
const crypto = require('crypto');

class AuthConfig {
    constructor() {
        this.config = {
            tenantId: process.env.AZURE_TENANT_ID,
            clientId: process.env.AZURE_CLIENT_ID,
            clientSecret: process.env.AZURE_CLIENT_SECRET,
            redirectUri: process.env.AZURE_REDIRECT_URI,
            authorizeUrl: `https://login.microsoftonline.com/${process.env.AZURE_TENANT_ID}/oauth2/v2.0/authorize`,
            tokenUrl: `https://login.microsoftonline.com/${process.env.AZURE_TENANT_ID}/oauth2/v2.0/token`,
            scope: 'openid profile email'
        };
    }

    // Middleware to ensure user is authenticated
    ensureAuthenticated(req, res, next) {
        if (req.session.user?.authenticated) {
            return next();
        }
        
        // Store the original URL for redirect after authentication
        req.session.returnTo = req.originalUrl;
        
        res.status(401).json({ 
            error: 'Authentication required',
            loginUrl: '/auth/login'
        });
    }

    // Get authentication routes
    getRoutes() {
        const router = express.Router();

        // Initiate authentication
        router.get('/login', (req, res) => {
            console.log('🔗 Starting authentication...');
            
            // Generate state for security
            const state = crypto.randomBytes(32).toString('hex');
            req.session.authState = state;
            
            // Build authorization URL
            const authUrl = `${this.config.authorizeUrl}?` + new URLSearchParams({
                client_id: this.config.clientId,
                response_type: 'code',
                redirect_uri: this.config.redirectUri,
                scope: this.config.scope,
                state: state,
                response_mode: 'query'
            });
            
            console.log('🚀 Redirecting to Azure AD...');
            res.redirect(authUrl);
        });

        // Handle authentication callback
        router.get('/callback', async (req, res) => {
            console.log('📥 Handling auth callback...');
            
            const { code, state, error, error_description } = req.query;
            
            // Check for errors
            if (error) {
                console.error('❌ Auth error:', error, error_description);
                return res.redirect('/?error=' + encodeURIComponent(error_description || error));
            }
            
            // Verify state
            if (!state || state !== req.session.authState) {
                console.error('❌ Invalid state parameter');
                return res.redirect('/?error=invalid_state');
            }
            
            if (!code) {
                console.error('❌ No authorization code received');
                return res.redirect('/?error=no_code');
            }
            
            try {
                console.log('🔄 Exchanging code for tokens...');
                
                // Exchange code for tokens
                const tokenResponse = await axios.post(this.config.tokenUrl, new URLSearchParams({
                    client_id: this.config.clientId,
                    client_secret: this.config.clientSecret,
                    code: code,
                    grant_type: 'authorization_code',
                    redirect_uri: this.config.redirectUri,
                }), {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                    }
                });
                
                const tokens = tokenResponse.data;
                console.log('✅ Tokens received successfully');
                
                // Decode the ID token to get user info
                if (tokens.id_token) {
                    const tokenParts = tokens.id_token.split('.');
                    const payload = JSON.parse(Buffer.from(tokenParts[1], 'base64').toString());
                    
                    // Store user info in session
                    req.session.user = {
                        id: payload.oid || payload.sub,
                        displayName: payload.name,
                        email: payload.email || payload.preferred_username,
                        firstName: payload.given_name,
                        lastName: payload.family_name,
                        authenticated: true,
                        accessToken: tokens.access_token,
                        profile: payload
                    };
                    
                    console.log('✅ User authenticated:', payload.name);
                    
                    // Save session explicitly
                    req.session.save((err) => {
                        if (err) {
                            console.error('❌ Session save error:', err);
                        } else {
                            console.log('✅ Session saved successfully');
                        }
                        
                        // Redirect to original URL or home
                        const returnTo = req.session.returnTo || '/';
                        delete req.session.returnTo;
                        delete req.session.authState;
                        
                        res.redirect(returnTo);
                    });
                } else {
                    console.error('❌ No ID token received');
                    res.redirect('/?error=no_id_token');
                }
                
            } catch (error) {
                console.error('❌ Token exchange failed:', error.response?.data || error.message);
                res.redirect('/?error=token_exchange_failed');
            }
        });

        // Handle logout
        router.get('/logout', (req, res) => {
            const user = req.session.user;
            console.log('Logging out user:', user?.displayName);
            
            req.session.destroy((err) => {
                if (err) {
                    console.error('Session destroy error:', err);
                }
                
                // Redirect to Microsoft logout endpoint for complete logout
                const logoutUrl = `https://login.microsoftonline.com/${this.config.tenantId}/oauth2/v2.0/logout?post_logout_redirect_uri=${encodeURIComponent('http://localhost:3000')}`;
                res.redirect(logoutUrl);
            });
        });

        // Get current user info (non-authenticated endpoint for status check)
        router.get('/user', (req, res) => {
            console.log('🔍 User endpoint called');
            console.log('Session ID:', req.sessionID);
            console.log('Session data:', req.session);
            console.log('User in session:', req.session.user);
            
            if (req.session.user?.authenticated) {
                console.log('✅ User is authenticated:', req.session.user.displayName);
                res.json({
                    user: {
                        id: req.session.user.id,
                        name: req.session.user.displayName,
                        email: req.session.user.email,
                        firstName: req.session.user.firstName,
                        lastName: req.session.user.lastName
                    },
                    isAuthenticated: true
                });
            } else {
                console.log('❌ User is not authenticated');
                res.json({
                    isAuthenticated: false,
                    user: null
                });
            }
        });

        // Health check for auth service
        router.get('/health', (req, res) => {
            res.json({
                status: 'healthy',
                authenticated: req.session.user?.authenticated || false,
                user: req.session.user?.displayName || null,
                timestamp: new Date().toISOString()
            });
        });

        return router;
    }

    // Validate configuration
    validateConfig() {
        const requiredVars = [
            'AZURE_CLIENT_ID',
            'AZURE_CLIENT_SECRET',
            'AZURE_TENANT_ID',
            'AZURE_REDIRECT_URI'
        ];

        const missingVars = requiredVars.filter(varName => !process.env[varName]);
        
        if (missingVars.length > 0) {
            throw new Error(`Missing required environment variables: ${missingVars.join(', ')}`);
        }

        console.log('✅ Azure AD configuration validated');
        console.log(`Tenant ID: ${process.env.AZURE_TENANT_ID}`);
        console.log(`Client ID: ${process.env.AZURE_CLIENT_ID}`);
        console.log(`Redirect URI: ${process.env.AZURE_REDIRECT_URI}`);
    }
}

module.exports = AuthConfig;