class DatabricksGenieChatbot {
    constructor() {
        this.conversationId = null;
        this.isAuthenticated = false;
        this.user = null;
        
        this.init();
    }

    init() {
        this.bindEventListeners();
        this.handleURLParams();
        this.checkAuthStatusWithRetry();
        this.autoResizeTextarea();
    }

    handleURLParams() {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('error')) {
            const error = urlParams.get('error');
            this.showErrorToast(`Authentication error: ${error}`);
            // Clean URL
            window.history.replaceState({}, document.title, window.location.pathname);
        } else if (urlParams.has('success')) {
            // Clean URL after successful auth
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
                    return; // Success, exit retry loop
                } else {
                    console.log(`❌ Auth check failed with status: ${response.status}`);
                }
            } catch (error) {
                console.error(`❌ Auth check failed (attempt ${i + 1}):`, error);
            }
            
            // If not the last attempt, wait before retrying
            if (i < maxRetries - 1) {
                console.log(`⏳ Retrying in ${delay}ms...`);
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        }
        
        // All retries failed
        console.log('❌ All authentication checks failed');
        this.isAuthenticated = false;
        this.updateUI();
    }

    bindEventListeners() {
        // Authentication buttons
        document.getElementById('auth-button').addEventListener('click', () => this.handleAuth());
        document.getElementById('sign-in-btn').addEventListener('click', () => this.signIn());
        
        // Chat form
        document.getElementById('chat-form').addEventListener('submit', (e) => this.handleChatSubmit(e));
        
        // Message input
        const messageInput = document.getElementById('message-input');
        messageInput.addEventListener('input', () => this.handleInputChange());
        messageInput.addEventListener('keydown', (e) => this.handleKeyDown(e));
    }

    updateUI() {
        const authRequired = document.getElementById('auth-required');
        const chatInterface = document.getElementById('chat-interface');
        const authButton = document.getElementById('auth-button');
        const userNameSpan = document.getElementById('user-name');

        if (this.isAuthenticated) {
            authRequired.style.display = 'none';
            chatInterface.style.display = 'flex';
            authButton.textContent = 'Sign Out';
            userNameSpan.textContent = this.user?.name || 'Authenticated User';
            
            // Focus on input
            setTimeout(() => {
                document.getElementById('message-input').focus();
            }, 100);
        } else {
            authRequired.style.display = 'flex';
            chatInterface.style.display = 'none';
            authButton.textContent = 'Sign In';
            userNameSpan.textContent = 'Please sign in';
        }
    }

    handleAuth() {
        if (this.isAuthenticated) {
            this.signOut();
        } else {
            this.signIn();
        }
    }

    signIn() {
        // For Microsoft authentication, we'll use the MSAL library approach
        // This is a simplified version - in production, you'd use MSAL.js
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
            this.conversationId = null;
            this.updateUI();
            this.clearChat();
        } catch (error) {
            console.error('Sign out error:', error);
            this.showErrorToast('Failed to sign out. Please try again.');
        }
    }

    handleInputChange() {
        const messageInput = document.getElementById('message-input');
        const sendButton = document.getElementById('send-button');
        const message = messageInput.value.trim();
        
        sendButton.disabled = !message;
        
        // Auto-resize textarea
        messageInput.style.height = 'auto';
        messageInput.style.height = Math.min(messageInput.scrollHeight, 120) + 'px';
    }

    handleKeyDown(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            document.getElementById('chat-form').dispatchEvent(new Event('submit'));
        }
    }

    containsTableData(text) {
        // Check if text contains markdown table format (| ... | ... |)
        const markdownTablePattern = /\|.*\|.*\|/;
        // Check if text contains the table indicators we send from server
        const hasTableIndicators = text.includes('---') && text.includes('|');
        
        return markdownTablePattern.test(text) || hasTableIndicators;
    }

    formatAsTable(text) {
        // Split text into parts (before table, table, after table)
        const lines = text.split('\n');
        let tableStart = -1;
        let tableEnd = -1;
        
        // Find table boundaries
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].includes('|') && lines[i].trim() !== '') {
                if (tableStart === -1) tableStart = i;
                tableEnd = i;
            } else if (tableStart !== -1 && tableEnd !== -1 && lines[i].trim() === '') {
                break;
            }
        }
        
        if (tableStart === -1) {
            // No table found, format with basic HTML
            return this.formatTextWithBasicHTML(text);
        }
        
        // Extract parts
        const beforeTable = lines.slice(0, tableStart);
        const tableLines = lines.slice(tableStart, tableEnd + 1);
        const afterTable = lines.slice(tableEnd + 1);
        
        // Build HTML
        let html = '';
        
        // Before table content
        if (beforeTable.length > 0) {
            html += '<div class="table-description">' + 
                   beforeTable.join('<br>').replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>') + 
                   '</div>';
        }
        
        // Build table
        if (tableLines.length >= 2) {
            html += '<div class="table-container">';
            html += '<table class="data-table">';
            
            // Header row
            const headerLine = tableLines[0];
            if (headerLine.includes('|')) {
                const headers = headerLine.split('|').map(h => h.trim()).filter(h => h !== '');
                html += '<thead><tr>';
                headers.forEach(header => {
                    html += `<th>${header.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')}</th>`;
                });
                html += '</tr></thead>';
            }
            
            // Data rows (skip separator line if exists)
            html += '<tbody>';
            for (let i = 1; i < tableLines.length; i++) {
                const line = tableLines[i];
                if (line.includes('---')) continue; // Skip separator line
                
                if (line.includes('|')) {
                    const cells = line.split('|').map(c => c.trim()).filter(c => c !== '');
                    html += '<tr>';
                    cells.forEach(cell => {
                        html += `<td>${cell.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')}</td>`;
                    });
                    html += '</tr>';
                }
            }
            html += '</tbody>';
            html += '</table>';
            html += '</div>';
        }
        
        // After table content
        if (afterTable.length > 0 && afterTable.some(line => line.trim() !== '')) {
            html += '<div class="table-footer">' + 
                   afterTable.join('<br>').replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>') + 
                   '</div>';
        }
        
        return html;
    }

    formatTextWithBasicHTML(text) {
        return text
            .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')  // Bold text
            .replace(/\n/g, '<br>');  // Line breaks
    }

    containsJSONData(text) {
        // Check if text contains JSON-like structures that might have data arrays
        return text.includes('```json') || 
               (text.includes('data_array') && text.includes('[')) ||
               (text.includes('Raw data:') && text.includes('{'));
    }

    formatJSONAsTable(text) {
        try {
            // Extract JSON from the text
            let jsonData = null;
            
            // If it's wrapped in ```json ... ```, extract it
            if (text.includes('```json')) {
                const jsonMatch = text.match(/```json\n(.*?)\n```/s);
                if (jsonMatch) {
                    jsonData = JSON.parse(jsonMatch[1]);
                }
            } else {
                // Try to find JSON object in the text
                const jsonMatch = text.match(/\{.*\}/s);
                if (jsonMatch) {
                    jsonData = JSON.parse(jsonMatch[0]);
                }
            }
            
            if (!jsonData) {
                return this.formatTextWithBasicHTML(text);
            }
            
            // Try to find tabular data in the JSON
            const tableData = this.extractTableFromJSON(jsonData);
            if (tableData) {
                return this.renderJSONTable(tableData, text);
            } else {
                // If no tabular data found, show a clean message
                return `<div class="table-description">Query completed successfully.</div>`;
            }
            
        } catch (error) {
            console.error('Error parsing JSON:', error);
            return this.formatTextWithBasicHTML(text);
        }
    }

    extractTableFromJSON(obj) {
        // Recursively search for arrays that look like tabular data
        const findTableData = (data, path = '') => {
            if (Array.isArray(data)) {
                // Check if this is a data array (array of arrays or array of objects)
                if (data.length > 0) {
                    // Array of arrays (like [[value1], [value2]])
                    if (Array.isArray(data[0])) {
                        return {
                            type: 'array_of_arrays',
                            data: data,
                            headers: null
                        };
                    }
                    // Array of objects
                    else if (typeof data[0] === 'object' && data[0] !== null) {
                        const headers = Object.keys(data[0]);
                        return {
                            type: 'array_of_objects',
                            data: data,
                            headers: headers
                        };
                    }
                    // Array of simple values
                    else {
                        return {
                            type: 'simple_array',
                            data: data,
                            headers: ['Value']
                        };
                    }
                }
            } else if (typeof data === 'object' && data !== null) {
                // Search nested objects
                for (const [key, value] of Object.entries(data)) {
                    const result = findTableData(value, `${path}.${key}`);
                    if (result) {
                        return result;
                    }
                }
            }
            return null;
        };
        
        return findTableData(obj);
    }

    renderJSONTable(tableData, originalText) {
        let html = '';
        
        // Add description if the original text had context
        const beforeJson = originalText.split(/```json|Raw data:/)[0].trim();
        if (beforeJson) {
            html += `<div class="table-description">${beforeJson.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')}</div>`;
        }
        
        html += '<div class="table-container">';
        html += '<table class="data-table">';
        
        // Add headers
        if (tableData.headers) {
            html += '<thead><tr>';
            tableData.headers.forEach(header => {
                html += `<th>${header}</th>`;
            });
            html += '</tr></thead>';
        }
        
        // Add data
        html += '<tbody>';
        tableData.data.forEach(row => {
            html += '<tr>';
            
            if (tableData.type === 'array_of_arrays') {
                row.forEach(cell => {
                    html += `<td><strong>${cell}</strong></td>`;
                });
            } else if (tableData.type === 'array_of_objects') {
                tableData.headers.forEach(header => {
                    const value = row[header];
                    html += `<td>${typeof value === 'number' ? `<strong>${value}</strong>` : value}</td>`;
                });
            } else if (tableData.type === 'simple_array') {
                html += `<td><strong>${row}</strong></td>`;
            }
            
            html += '</tr>';
        });
        html += '</tbody>';
        html += '</table>';
        html += '</div>';
        
        return html;
    }

    autoResizeTextarea() {
        const textarea = document.getElementById('message-input');
        textarea.addEventListener('input', () => {
            textarea.style.height = 'auto';
            textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
        });
    }

    async handleChatSubmit(e) {
        e.preventDefault();
        
        const messageInput = document.getElementById('message-input');
        const message = messageInput.value.trim();
        
        if (!message) return;

        // Clear input and disable form
        messageInput.value = '';
        messageInput.style.height = 'auto';
        this.setFormDisabled(true);

        // Add user message to chat
        this.addMessage(message, 'user');

        // Show typing indicator
        this.showTypingIndicator();

        try {
            let response;
            
            if (this.conversationId) {
                // Continue existing conversation
                response = await this.sendFollowUpMessage(message);
            } else {
                // Start new conversation
                response = await this.startConversation(message);
            }

            this.hideTypingIndicator();
            
            if (response.conversationId) {
                this.conversationId = response.conversationId;
            }

            // Add bot response to chat
            console.log('📥 Received response from server:', {
                response: response.response?.substring(0, 100) + (response.response?.length > 100 ? '...' : ''),
                hasAttachments: !!(response.attachments && response.attachments.length > 0),
                responseLength: response.response?.length || 0
            });
            
            this.addMessage(response.response, 'bot', response.attachments);
            
        } catch (error) {
            console.error('Chat error:', error);
            this.hideTypingIndicator();
            this.addMessage('Sorry, I encountered an error processing your message. Please try again.', 'bot', [], true);
            this.showErrorToast('Failed to send message. Please try again.');
        } finally {
            this.setFormDisabled(false);
            messageInput.focus();
        }
    }

    async startConversation(message) {
        const response = await fetch('/api/chat/start', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({ message })
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Failed to start conversation');
        }

        return response.json();
    }

    async sendFollowUpMessage(message) {
        const response = await fetch('/api/chat/continue', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({ 
                conversationId: this.conversationId,
                message 
            })
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Failed to send message');
        }

        return response.json();
    }

    addMessage(text, sender, attachments = [], isError = false) {
        const messagesContainer = document.getElementById('chat-messages');
        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${sender}-message${isError ? ' error-message' : ''}`;

        const avatar = document.createElement('div');
        avatar.className = 'message-avatar';
        
        if (sender === 'bot') {
            avatar.innerHTML = '<i class="fas fa-robot"></i>';
        } else {
            avatar.innerHTML = '<i class="fas fa-user"></i>';
        }

        const content = document.createElement('div');
        content.className = 'message-content';

        const messageText = document.createElement('div');
        messageText.className = 'message-text';
        
        // Check if the text contains table data or JSON data and format accordingly
        console.log('🎨 Formatting message:', {
            length: text?.length || 0,
            hasTableData: this.containsTableData(text),
            hasJSONData: this.containsJSONData(text),
            preview: text?.substring(0, 50) + (text?.length > 50 ? '...' : '')
        });
        
        if (this.containsTableData(text)) {
            console.log('📊 Formatting as table');
            messageText.innerHTML = this.formatAsTable(text);
        } else if (this.containsJSONData(text)) {
            console.log('📋 Formatting as JSON table');
            messageText.innerHTML = this.formatJSONAsTable(text);
        } else {
            console.log('📝 Formatting as plain text');
            messageText.textContent = text;
        }

        const timestamp = document.createElement('div');
        timestamp.className = 'message-time';
        timestamp.textContent = new Date().toLocaleTimeString([], { 
            hour: '2-digit', 
            minute: '2-digit' 
        });

        content.appendChild(messageText);

        // Skip attachments display - data is now properly formatted in the main message content

        content.appendChild(timestamp);

        if (sender === 'user') {
            messageDiv.appendChild(content);
            messageDiv.appendChild(avatar);
        } else {
            messageDiv.appendChild(avatar);
            messageDiv.appendChild(content);
        }

        messagesContainer.appendChild(messageDiv);
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }

    showTypingIndicator() {
        document.getElementById('typing-indicator').style.display = 'flex';
    }

    hideTypingIndicator() {
        document.getElementById('typing-indicator').style.display = 'none';
    }

    setFormDisabled(disabled) {
        const messageInput = document.getElementById('message-input');
        const sendButton = document.getElementById('send-button');
        
        messageInput.disabled = disabled;
        sendButton.disabled = disabled;
        
        if (!disabled) {
            this.handleInputChange(); // Re-check if send button should be enabled
        }
    }

    clearChat() {
        const messagesContainer = document.getElementById('chat-messages');
        // Keep only the welcome message
        const welcomeMessage = messagesContainer.querySelector('.message.bot-message');
        messagesContainer.innerHTML = '';
        if (welcomeMessage) {
            messagesContainer.appendChild(welcomeMessage);
        }
    }

    showErrorToast(message) {
        const toast = document.getElementById('error-toast');
        const messageSpan = document.getElementById('error-message');
        
        messageSpan.textContent = message;
        toast.style.display = 'flex';
        
        // Auto-hide after 5 seconds
        setTimeout(() => {
            this.hideErrorToast();
        }, 5000);
    }

    showSuccessToast(message) {
        const toast = document.getElementById('success-toast');
        const messageSpan = document.getElementById('success-message');
        
        messageSpan.textContent = message;
        toast.style.display = 'flex';
        
        // Auto-hide after 3 seconds
        setTimeout(() => {
            this.hideSuccessToast();
        }, 3000);
    }

    hideErrorToast() {
        document.getElementById('error-toast').style.display = 'none';
    }

    hideSuccessToast() {
        document.getElementById('success-toast').style.display = 'none';
    }
}

// Global functions for toast close buttons
function hideErrorToast() {
    document.getElementById('error-toast').style.display = 'none';
}

function hideSuccessToast() {
    document.getElementById('success-toast').style.display = 'none';
}

// Initialize the chatbot when the page loads
document.addEventListener('DOMContentLoaded', () => {
    window.chatbot = new DatabricksGenieChatbot();
});

// Handle page visibility change to refresh auth status
document.addEventListener('visibilitychange', () => {
    if (!document.hidden && window.chatbot) {
        window.chatbot.checkAuthStatusWithRetry();
    }
});

// Handle window focus to refresh auth status (useful after OAuth redirect)
window.addEventListener('focus', () => {
    if (window.chatbot) {
        setTimeout(() => {
            window.chatbot.checkAuthStatusWithRetry();
        }, 500);
    }
});
