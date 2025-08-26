class DatabricksSDKManager {
    constructor() {
        this.isAuthenticated = false;
        this.user = null;
        this.dashboard = null;
        this.dashboardConfig = null;
        this.isLoading = false;
        
        this.init();
    }

    init() {
        this.bindEventListeners();
        this.handleURLParams();
        this.checkAuthStatusWithRetry();
    }

    handleURLParams() {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('error')) {
            const error = urlParams.get('error');
            this.showErrorToast(`Authentication error: ${error}`);
            window.history.replaceState({}, document.title, window.location.pathname);
        } else if (urlParams.has('success')) {
            window.history.replaceState({}, document.title, window.location.pathname);
        }
    }

    async checkAuthStatusWithRetry(maxRetries = 3, delay = 1000) {
        for (let i = 0; i < maxRetries; i++) {
            try {
                console.log(`🔍 Checking authentication status (attempt ${i + 1}/${maxRetries})...`);
                
                const response = await fetch('/auth/user', {
                    credentials: 'include'
                });
                
                if (response.ok) {
                    const data = await response.json();
                    console.log('✅ Auth status received:', data);
                    this.isAuthenticated = data.isAuthenticated;
                    this.user = data.user;
                    this.updateUI();
                    return;
                } else {
                    console.log(`❌ Auth check failed with status: ${response.status}`);
                }
            } catch (error) {
                console.error(`❌ Auth check failed (attempt ${i + 1}):`, error);
            }
            
            if (i < maxRetries - 1) {
                console.log(`⏳ Retrying in ${delay}ms...`);
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        }
        
        console.log('❌ All authentication checks failed');
        this.isAuthenticated = false;
        this.updateUI();
    }

    bindEventListeners() {
        // Authentication buttons
        const authButton = document.getElementById('auth-button');
        const signInBtn = document.getElementById('sign-in-btn');
        const fullscreenBtn = document.getElementById('fullscreen-dashboard');
        
        if (authButton) {
            authButton.addEventListener('click', () => this.handleAuth());
        } else {
            console.warn('⚠️ Auth button not found');
        }
        
        if (signInBtn) {
            signInBtn.addEventListener('click', () => this.signIn());
        } else {
            console.warn('⚠️ Sign-in button not found');
        }
        
        // Dashboard controls
        if (fullscreenBtn) {
            fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());
        } else {
            console.warn('⚠️ Fullscreen button not found');
        }
    }

    updateUI() {
        const authRequired = document.getElementById('auth-required');
        const embedInterface = document.getElementById('embed-interface');
        const authButton = document.getElementById('auth-button');
        const userNameSpan = document.getElementById('user-name');

        // Check if elements exist before accessing them
        if (!authRequired || !embedInterface || !authButton || !userNameSpan) {
            console.error('❌ UI elements not found:', {
                authRequired: !!authRequired,
                embedInterface: !!embedInterface,
                authButton: !!authButton,
                userNameSpan: !!userNameSpan
            });
            return;
        }

        if (this.isAuthenticated) {
            authRequired.style.display = 'none';
            embedInterface.style.display = 'block';
            authButton.textContent = 'Sign Out';
            userNameSpan.textContent = this.user?.name || 'Authenticated User';
            this.updateConnectionStatus('authenticated', 'Authenticated');
            
            // Automatically load dashboard when authenticated
            if (!this.dashboard && !this.isLoading) {
                console.log('🚀 Auto-loading dashboard for authenticated user...');
                setTimeout(() => this.loadDashboard(), 500); // Small delay to ensure UI is ready
            }
        } else {
            authRequired.style.display = 'flex';
            embedInterface.style.display = 'none';
            authButton.textContent = 'Sign In';
            userNameSpan.textContent = 'Please sign in';
            this.updateConnectionStatus('disconnected', 'Disconnected');
        }
    }

    updateConnectionStatus(status, text) {
        const statusElement = document.getElementById('connection-status');
        const statusText = document.getElementById('status-text');
        
        if (!statusElement || !statusText) {
            console.warn('⚠️ Connection status elements not found');
            return;
        }
        
        // Remove all status classes
        statusElement.className = 'status-indicator';
        statusElement.classList.add(status);
        statusText.textContent = text;
    }

    handleAuth() {
        if (this.isAuthenticated) {
            this.signOut();
        } else {
            this.signIn();
        }
    }

    signIn() {
        window.location.href = '/auth/login';
    }

    async signOut() {
        try {
            await fetch('/auth/logout', {
                method: 'GET',
                credentials: 'include'
            });
            this.isAuthenticated = false;
            this.user = null;
            this.dashboardConfig = null;
            this.updateUI();
            this.clearDashboard();
        } catch (error) {
            console.error('Sign out error:', error);
            this.showErrorToast('Failed to sign out. Please try again.');
        }
    }

    async loadDashboard() {
        if (!this.isAuthenticated || this.isLoading) return;

        console.log('🔗 Loading Databricks dashboard...');
        this.isLoading = true;
        this.updateConnectionStatus('loading', 'Loading...');
        
        try {
            // Get dashboard configuration from server
            console.log('🔗 Fetching dashboard configuration from server...');
            const configResponse = await fetch('/api/dashboard/config', {
                credentials: 'include'
            });

            console.log('📡 Config response status:', configResponse.status);
            
            if (!configResponse.ok) {
                console.error('❌ Config response not OK:', configResponse.status, configResponse.statusText);
                const error = await configResponse.json();
                console.error('❌ Config error details:', error);
                throw new Error(error.message || `Failed to get dashboard configuration (${configResponse.status})`);
            }

            this.dashboardConfig = await configResponse.json();
            console.log('✅ Dashboard config received successfully');
            console.log('📊 Config details:', {
                instanceUrl: this.dashboardConfig.instanceUrl,
                workspaceId: this.dashboardConfig.workspaceId,
                dashboardId: this.dashboardConfig.dashboardId,
                hasToken: !!this.dashboardConfig.token,
                tokenPrefix: this.dashboardConfig.token?.substring(0, 10) + '...'
            });

            // Update UI with dashboard info
            this.showDashboardInfo();

            // Initialize Databricks dashboard using the SDK
            await this.initializeDatabricksDashboard();
            
        } catch (error) {
            console.error('❌ Dashboard loading error:', error);
            this.showErrorToast(`Failed to load dashboard: ${error.message}`);
            this.updateConnectionStatus('error', 'Connection Error');
        } finally {
            this.isLoading = false;
        }
    }

    async initializeDatabricksDashboard() {
        console.log('🚀 Initializing Databricks dashboard with iframe...');
        console.log('📊 Dashboard config received:', this.dashboardConfig);
        
        // Show SDK container and hide placeholder
        const placeholder = document.getElementById('dashboard-placeholder');
        const container = document.getElementById('dashboard-container');
        const loadingOverlay = document.getElementById('sdk-loading');
        
        // Check if elements exist before accessing their properties
        if (!placeholder || !container || !loadingOverlay) {
            console.error('❌ Dashboard elements not found:', {
                placeholder: !!placeholder,
                container: !!container,
                loadingOverlay: !!loadingOverlay
            });
            throw new Error('Required dashboard elements not found in DOM');
        }
        
        placeholder.style.display = 'none';
        container.style.display = 'block';
        loadingOverlay.style.display = 'flex';

        try {
            // Validate configuration
            if (!this.dashboardConfig?.instanceUrl || !this.dashboardConfig?.workspaceId || !this.dashboardConfig?.dashboardId) {
                throw new Error('Missing required dashboard configuration');
            }
            
            console.log('📊 Dashboard configuration:', {
                instanceUrl: this.dashboardConfig.instanceUrl,
                workspaceId: this.dashboardConfig.workspaceId,
                dashboardId: this.dashboardConfig.dashboardId
            });
            
            // Construct the iframe embed URL using your suggested format
            const embedUrl = `${this.dashboardConfig.instanceUrl}/embed/dashboardsv3/${this.dashboardConfig.dashboardId}?o=${this.dashboardConfig.workspaceId}`;
            console.log('📊 Dashboard embed URL:', embedUrl);
            
            // Clear any existing content and create iframe
            container.innerHTML = `
                <iframe
                    src="${embedUrl}"
                    width="100%"
                    height="600"
                    frameborder="0"
                    style="border: none; border-radius: 8px; min-height: 600px;"
                    sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-top-navigation"
                    loading="lazy"
                    title="Databricks Dashboard">
                </iframe>
            `;
            
            console.log('✅ Dashboard iframe created successfully');
            
            // Wait a moment for the iframe to start loading
            await new Promise(resolve => setTimeout(resolve, 1000));
            
            this.updateConnectionStatus('connected', 'Connected');
            this.showSuccessToast('Dashboard loaded successfully');
            
            // Enable fullscreen button
            document.getElementById('fullscreen-dashboard').disabled = false;
            
            this.updateLastUpdated();
            
        } catch (error) {
            console.error('❌ Dashboard initialization failed:', error);
            console.error('Error details:', {
                name: error.name,
                message: error.message,
                stack: error.stack
            });
            
            this.handleIframeError(error);
        } finally {
            loadingOverlay.style.display = 'none';
        }
    }

    handleIframeError(error) {
        const placeholder = document.getElementById('dashboard-placeholder');
        const container = document.getElementById('dashboard-container');
        
        // Check if elements exist before accessing them
        if (!placeholder || !container) {
            console.error('❌ Error handling elements not found:', {
                placeholder: !!placeholder,
                container: !!container
            });
            return;
        }
        
        // Show placeholder, hide container
        container.style.display = 'none';
        placeholder.style.display = 'flex';
        
        this.updateConnectionStatus('error', 'Failed to Load');
        
        let errorMessage = 'Failed to load dashboard';
        if (error.message.includes('configuration')) {
            errorMessage = 'Dashboard configuration is incomplete. Please check your environment settings.';
        } else if (error.message.includes('network') || error.message.includes('fetch')) {
            errorMessage = 'Network connection issue. Please check your connection.';
        } else if (error.message.includes('permission')) {
            errorMessage = 'You don\'t have permission to access this dashboard.';
        } else if (error.message.includes('authentication')) {
            errorMessage = 'Authentication issue. Please sign in to Databricks.';
        }
        
        this.showErrorToast(errorMessage);
    }

    showDashboardInfo() {
        const infoDiv = document.getElementById('dashboard-info');
        const workspaceSpan = document.getElementById('dashboard-workspace');
        
        if (!infoDiv || !workspaceSpan) {
            console.warn('⚠️ Dashboard info elements not found');
            return;
        }
        
        if (this.dashboardConfig) {
            workspaceSpan.textContent = `Workspace: ${this.dashboardConfig.workspaceId}`;
            infoDiv.style.display = 'flex';
        }
    }

    refreshDashboard() {
        if (!this.isLoading) {
            console.log('🔄 Refreshing dashboard iframe...');
            
            try {
                const container = document.getElementById('dashboard-container');
                const iframe = container.querySelector('iframe');
                
                if (iframe) {
                    // Reload the iframe by setting its src again
                    const currentSrc = iframe.src;
                    iframe.src = 'about:blank';
                    setTimeout(() => {
                        iframe.src = currentSrc;
                        this.updateLastUpdated();
                        this.showSuccessToast('Dashboard refreshed');
                    }, 100);
                } else {
                    // No iframe found, reinitialize dashboard
                    this.initializeDatabricksDashboard();
                }
                
            } catch (error) {
                console.error('❌ Refresh error:', error);
                this.showErrorToast('Failed to refresh dashboard');
            }
        }
    }

    toggleFullscreen() {
        const container = document.getElementById('dashboard-container');
        
        if (!container) {
            console.error('❌ Dashboard container not found for fullscreen');
            return;
        }
        
        if (!document.fullscreenElement) {
            // Enter fullscreen
            const requestFullscreen = container.requestFullscreen || 
                                    container.webkitRequestFullscreen || 
                                    container.mozRequestFullScreen || 
                                    container.msRequestFullscreen;
            
            if (requestFullscreen) {
                requestFullscreen.call(container).then(() => {
                    console.log('📺 Entered fullscreen mode');
                    this.updateFullscreenButton(true);
                    this.adjustIframeForFullscreen(true);
                }).catch(err => {
                    console.error('Error entering fullscreen:', err);
                    this.showErrorToast('Unable to enter fullscreen mode');
                });
            } else {
                this.showErrorToast('Fullscreen not supported in this browser');
            }
        } else {
            // Exit fullscreen
            const exitFullscreen = document.exitFullscreen || 
                                  document.webkitExitFullscreen || 
                                  document.mozCancelFullScreen || 
                                  document.msExitFullscreen;
            
            if (exitFullscreen) {
                exitFullscreen.call(document).then(() => {
                    console.log('📺 Exited fullscreen mode');
                    this.updateFullscreenButton(false);
                    this.adjustIframeForFullscreen(false);
                });
            }
        }
    }

    updateFullscreenButton(isFullscreen) {
        const fullscreenBtn = document.getElementById('fullscreen-dashboard');
        if (fullscreenBtn) {
            if (isFullscreen) {
                fullscreenBtn.innerHTML = '<i class="fas fa-compress"></i> Exit Fullscreen';
            } else {
                fullscreenBtn.innerHTML = '<i class="fas fa-expand"></i> Fullscreen';
            }
        }
    }

    adjustIframeForFullscreen(isFullscreen) {
        const container = document.getElementById('dashboard-container');
        const iframe = container?.querySelector('iframe');
        
        if (iframe) {
            if (isFullscreen) {
                // Force iframe to use full viewport
                iframe.style.width = '100vw';
                iframe.style.height = '100vh';
                iframe.style.border = 'none';
                iframe.style.borderRadius = '0';
                console.log('📺 Iframe adjusted for fullscreen');
            } else {
                // Reset iframe to normal size
                iframe.style.width = '100%';
                iframe.style.height = '100%';
                iframe.style.border = 'none';
                iframe.style.borderRadius = '8px';
                console.log('📺 Iframe reset to normal size');
            }
        }
    }

    // Export functionality removed - no button to trigger it

    // Share functionality removed - no button to trigger it

    clearDashboard() {
        const placeholder = document.getElementById('dashboard-placeholder');
        const container = document.getElementById('dashboard-container');
        const infoDiv = document.getElementById('dashboard-info');
        
        // Destroy existing dashboard instance
        if (this.dashboard && typeof this.dashboard.destroy === 'function') {
            try {
                this.dashboard.destroy();
            } catch (error) {
                console.warn('Error destroying dashboard:', error);
            }
        }
        
        this.dashboard = null;
        this.dashboardConfig = null;
        
        // Reset UI - check if elements exist first
        if (placeholder) placeholder.style.display = 'flex';
        if (container) container.style.display = 'none';
        if (infoDiv) infoDiv.style.display = 'none';
        
        // Disable fullscreen button
        const fullscreenBtn = document.getElementById('fullscreen-dashboard');
        if (fullscreenBtn) {
            fullscreenBtn.disabled = true;
        }
        
        this.updateConnectionStatus('disconnected', 'Disconnected');
    }

    updateLastUpdated() {
        const lastUpdated = document.getElementById('last-updated');
        if (lastUpdated) {
            lastUpdated.textContent = `Last updated: ${new Date().toLocaleTimeString()}`;
        }
    }

    showErrorToast(message) {
        const toast = document.getElementById('error-toast');
        const messageSpan = document.getElementById('error-message');
        
        if (!toast || !messageSpan) {
            console.error('❌ Error toast elements not found');
            return;
        }
        
        messageSpan.textContent = message;
        toast.style.display = 'flex';
        
        setTimeout(() => {
            this.hideErrorToast();
        }, 5000);
    }

    showSuccessToast(message) {
        const toast = document.getElementById('success-toast');
        const messageSpan = document.getElementById('success-message');
        
        if (!toast || !messageSpan) {
            console.error('❌ Success toast elements not found');
            return;
        }
        
        messageSpan.textContent = message;
        toast.style.display = 'flex';
        
        setTimeout(() => {
            this.hideSuccessToast();
        }, 3000);
    }

    hideErrorToast() {
        const toast = document.getElementById('error-toast');
        if (toast) toast.style.display = 'none';
    }

    hideSuccessToast() {
        const toast = document.getElementById('success-toast');
        if (toast) toast.style.display = 'none';
    }
}

// Global functions for UI controls
function hideErrorToast() {
    const toast = document.getElementById('error-toast');
    if (toast) toast.style.display = 'none';
}

function hideSuccessToast() {
    const toast = document.getElementById('success-toast');
    if (toast) toast.style.display = 'none';
}

// Initialize the SDK manager when the page loads
document.addEventListener('DOMContentLoaded', () => {
    window.sdkManager = new DatabricksSDKManager();
});

// Handle page visibility change to refresh auth status
document.addEventListener('visibilitychange', () => {
    if (!document.hidden && window.sdkManager && window.sdkManager.isAuthenticated) {
        window.sdkManager.checkAuthStatusWithRetry();
    }
});

// Handle window focus to refresh auth status
window.addEventListener('focus', () => {
    if (window.sdkManager) {
        setTimeout(() => {
            window.sdkManager.checkAuthStatusWithRetry();
        }, 500);
    }
});

// Handle fullscreen changes
document.addEventListener('fullscreenchange', () => {
    if (window.sdkManager) {
        const isFullscreen = !!document.fullscreenElement;
        window.sdkManager.updateFullscreenButton(isFullscreen);
        window.sdkManager.adjustIframeForFullscreen(isFullscreen);
    }
});

// Handle webkit fullscreen changes
document.addEventListener('webkitfullscreenchange', () => {
    if (window.sdkManager) {
        const isFullscreen = !!document.webkitFullscreenElement;
        window.sdkManager.updateFullscreenButton(isFullscreen);
        window.sdkManager.adjustIframeForFullscreen(isFullscreen);
    }
});

// Handle moz fullscreen changes
document.addEventListener('mozfullscreenchange', () => {
    if (window.sdkManager) {
        const isFullscreen = !!document.mozFullScreenElement;
        window.sdkManager.updateFullscreenButton(isFullscreen);
        window.sdkManager.adjustIframeForFullscreen(isFullscreen);
    }
});

// Handle MS fullscreen changes
document.addEventListener('MSFullscreenChange', () => {
    if (window.sdkManager) {
        const isFullscreen = !!document.msFullscreenElement;
        window.sdkManager.updateFullscreenButton(isFullscreen);
        window.sdkManager.adjustIframeForFullscreen(isFullscreen);
    }
});