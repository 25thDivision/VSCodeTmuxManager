"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.TmuxService = void 0;
const cp = __importStar(require("child_process"));
const util = __importStar(require("util"));
const vscode = __importStar(require("vscode"));
const execFile = util.promisify(cp.execFile);
class TmuxService {
    constructor() {
        this.cache = null;
        this.CACHE_DURATION = 2000; // 2 seconds
        this.tmuxInstalled = null;
    }
    async tmux(args) {
        return execFile('tmux', args);
    }
    async checkTmuxInstallation() {
        if (this.tmuxInstalled !== null) {
            return this.tmuxInstalled;
        }
        try {
            await this.tmux(['-V']);
            this.tmuxInstalled = true;
            return true;
        }
        catch (error) {
            this.tmuxInstalled = false;
            vscode.window.showErrorMessage('tmux is not installed or not in PATH. Please install tmux to use this extension.');
            return false;
        }
    }
    isCacheValid() {
        return this.cache !== null && (Date.now() - this.cache.timestamp) < this.CACHE_DURATION;
    }
    // tmux reports a stopped server as "no server running", but when the socket file
    // has never been created it reports "error connecting to <path> (No such file or directory)".
    isNoServerError(errorMessage) {
        return errorMessage.includes('no server running')
            || (errorMessage.includes('error connecting to') && errorMessage.includes('No such file or directory'));
    }
    async getTmuxData() {
        try {
            const [sessionsOutput, windowsOutput, panesOutput] = await Promise.all([
                this.tmux(['list-sessions', '-F', '#{session_id}:#{session_attached}:#{session_created}:#{session_activity}:#{session_name}']),
                this.tmux(['list-windows', '-a', '-F', '#{session_id}:#{window_id}:#{window_index}:#{window_active}:#{window_name}']),
                this.tmux(['list-panes', '-a', '-F', '#{session_id}:#{window_id}:#{pane_id}:#{pane_index}:#{pane_active}:#{pane_pid}:#{pane_current_command}:#{pane_current_path}'])
            ]);
            return this.parseTmuxData(sessionsOutput.stdout, windowsOutput.stdout, panesOutput.stdout);
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (this.isNoServerError(errorMessage)) {
                // No tmux server running is not an error, just return empty array
                return [];
            }
            vscode.window.showErrorMessage(`Failed to get tmux data: ${errorMessage}`);
            throw error;
        }
    }
    parseTmuxData(sessionsData, windowsData, panesData) {
        // Parse sessions
        const sessionsMap = new Map();
        if (sessionsData) {
            sessionsData.trim().split('\n').forEach(line => {
                // Fixed fields come first; the name is last and may itself contain ':'
                const parts = line.split(':');
                const [id, attached, created, activity] = parts;
                const name = parts.slice(4).join(':');
                if (id) {
                    sessionsMap.set(id, {
                        id,
                        name,
                        isAttached: attached === '1',
                        created,
                        lastActivity: activity,
                        windows: []
                    });
                }
            });
        }
        // Parse panes
        const panesByWindow = new Map();
        if (panesData) {
            panesData.trim().split('\n').forEach(line => {
                const parts = line.split(':');
                if (parts.length >= 8) {
                    // 6 fixed fields, then the command; the rest is the path and may contain ':'
                    const [sessionId, windowId, paneId, paneIndex, isActive, pid, paneCommand] = parts;
                    const currentPath = parts.slice(7).join(':');
                    if (!panesByWindow.has(windowId)) {
                        panesByWindow.set(windowId, []);
                    }
                    panesByWindow.get(windowId).push({
                        id: paneId,
                        sessionId,
                        windowId,
                        sessionName: '',
                        windowIndex: '',
                        index: paneIndex,
                        command: paneCommand,
                        currentPath: currentPath || '~',
                        isActive: isActive === '1',
                        pid: parseInt(pid) || 0
                    });
                }
            });
        }
        // Parse windows
        const windowsBySession = new Map();
        if (windowsData) {
            windowsData.trim().split('\n').forEach(line => {
                // 4 fixed fields; the rest is the window name and may contain ':'
                const parts = line.split(':');
                const [sessionId, windowId, windowIndex, isActive] = parts;
                const windowName = parts.slice(4).join(':');
                if (sessionId && windowId) {
                    if (!windowsBySession.has(sessionId)) {
                        windowsBySession.set(sessionId, []);
                    }
                    windowsBySession.get(sessionId).push({
                        id: windowId,
                        sessionId,
                        sessionName: '',
                        index: windowIndex,
                        name: windowName,
                        isActive: isActive === '1',
                        panes: panesByWindow.get(windowId) || []
                    });
                }
            });
        }
        // Combine data
        const sessions = [];
        sessionsMap.forEach(session => {
            const windows = windowsBySession.get(session.id) || [];
            windows.forEach(tmuxWindow => {
                tmuxWindow.sessionName = session.name;
                tmuxWindow.panes.forEach(pane => {
                    pane.sessionName = session.name;
                    pane.windowIndex = tmuxWindow.index;
                });
            });
            session.windows = windows;
            sessions.push(session);
        });
        return sessions;
    }
    async getTmuxTree() {
        if (!await this.checkTmuxInstallation()) {
            return [];
        }
        // Use cache if valid
        if (this.isCacheValid()) {
            return this.cache.data;
        }
        try {
            const data = await this.getTmuxData();
            this.cache = {
                data,
                timestamp: Date.now()
            };
            return data;
        }
        catch (error) {
            // Return cached data if available, even if stale
            if (this.cache) {
                return this.cache.data;
            }
            return [];
        }
    }
    clearCache() {
        this.cache = null;
    }
    async getTmuxTreeFresh() {
        this.clearCache();
        return this.getTmuxTree();
    }
    async getSessions() {
        if (!await this.checkTmuxInstallation()) {
            return [];
        }
        try {
            const { stdout } = await this.tmux(['list-sessions', '-F', '#{session_name}']);
            if (stdout && stdout.trim()) {
                return stdout.trim().split('\n').filter(name => name.length > 0);
            }
            return [];
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (!this.isNoServerError(errorMessage)) {
                vscode.window.showWarningMessage(`Failed to get sessions: ${errorMessage}`);
            }
            return [];
        }
    }
    async renameSession(session, newName) {
        if (!await this.checkTmuxInstallation()) {
            return;
        }
        try {
            await this.tmux(['rename-session', '-t', session.id, newName]);
            this.clearCache(); // Clear cache after modification
            vscode.window.showInformationMessage(`Session renamed from "${session.name}" to "${newName}"`);
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`Failed to rename session "${session.name}" to "${newName}": ${errorMessage}`);
            throw error;
        }
    }
    async renameWindow(window, newName) {
        if (!await this.checkTmuxInstallation()) {
            return;
        }
        try {
            await this.tmux(['rename-window', '-t', window.id, newName]);
            this.clearCache(); // Clear cache after modification
            vscode.window.showInformationMessage(`Window ${window.index} renamed to "${newName}"`);
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('session not found')) {
                vscode.window.showErrorMessage(`Session "${window.sessionName}" not found`);
            }
            else if (errorMessage.includes('window not found')) {
                vscode.window.showErrorMessage(`Window ${window.index} not found in session "${window.sessionName}"`);
            }
            else {
                vscode.window.showErrorMessage(`Failed to rename window ${window.index}: ${errorMessage}`);
            }
            throw error;
        }
    }
    async newSession(sessionName) {
        if (!await this.checkTmuxInstallation()) {
            throw new Error('tmux is not installed');
        }
        try {
            const { stdout } = await this.tmux(['new-session', '-d', '-P', '-F', '#{session_id}', '-s', sessionName]);
            this.clearCache(); // Clear cache after modification
            vscode.window.showInformationMessage(`Created new session "${sessionName}"`);
            return stdout.trim();
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('duplicate session')) {
                vscode.window.showErrorMessage(`Session "${sessionName}" already exists`);
            }
            else {
                vscode.window.showErrorMessage(`Failed to create session "${sessionName}": ${errorMessage}`);
            }
            throw error;
        }
    }
    async deleteSession(session) {
        if (!await this.checkTmuxInstallation()) {
            return;
        }
        try {
            await this.tmux(['kill-session', '-t', session.id]);
            this.clearCache(); // Clear cache after modification
            vscode.window.showInformationMessage(`Deleted session "${session.name}"`);
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('session not found')) {
                vscode.window.showWarningMessage(`Session "${session.name}" not found`);
            }
            else {
                vscode.window.showErrorMessage(`Failed to delete session "${session.name}": ${errorMessage}`);
            }
            throw error;
        }
    }
    async killWindow(window) {
        if (!await this.checkTmuxInstallation()) {
            return;
        }
        try {
            await this.tmux(['kill-window', '-t', window.id]);
            this.clearCache(); // Clear cache after modification
            vscode.window.showInformationMessage(`Killed window ${window.index} in session "${window.sessionName}"`);
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('window not found')) {
                vscode.window.showWarningMessage(`Window ${window.index} not found in session "${window.sessionName}"`);
            }
            else {
                vscode.window.showErrorMessage(`Failed to kill window ${window.index}: ${errorMessage}`);
            }
            throw error;
        }
    }
    async killPane(pane) {
        if (!await this.checkTmuxInstallation()) {
            return;
        }
        try {
            await this.tmux(['kill-pane', '-t', pane.id]);
            this.clearCache(); // Clear cache after modification
            vscode.window.showInformationMessage(`Killed pane ${pane.index} in window ${pane.windowIndex}`);
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('pane not found')) {
                vscode.window.showWarningMessage(`Pane ${pane.index} not found in window ${pane.windowIndex}`);
            }
            else {
                vscode.window.showErrorMessage(`Failed to kill pane ${pane.index}: ${errorMessage}`);
            }
            throw error;
        }
    }
    async selectWindow(windowId) {
        if (!await this.checkTmuxInstallation()) {
            return;
        }
        try {
            await this.tmux(['select-window', '-t', windowId]);
        }
        catch (error) {
            // Don't show error message here, as it might be confusing if attach works.
            // But log it for debugging
            console.warn(`Failed to select window ${windowId}:`, error);
        }
    }
    async selectPane(paneId) {
        if (!await this.checkTmuxInstallation()) {
            return;
        }
        try {
            await this.tmux(['select-pane', '-t', paneId]);
        }
        catch (error) {
            // Don't show error message here.
            // But log it for debugging
            console.warn(`Failed to select pane ${paneId}:`, error);
        }
    }
    async newWindow(session, windowName) {
        if (!await this.checkTmuxInstallation()) {
            return;
        }
        try {
            const args = ['new-window', '-t', session.id + ':'];
            if (windowName) {
                args.push('-n', windowName);
            }
            await this.tmux(args);
            this.clearCache(); // Clear cache after modification
            const message = windowName
                ? `Created new window "${windowName}" in session "${session.name}"`
                : `Created new window in session "${session.name}"`;
            vscode.window.showInformationMessage(message);
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('session not found')) {
                vscode.window.showErrorMessage(`Session "${session.name}" not found`);
            }
            else {
                vscode.window.showErrorMessage(`Failed to create new window: ${errorMessage}`);
            }
            throw error;
        }
    }
    async splitPane(pane, direction) {
        if (!await this.checkTmuxInstallation()) {
            return;
        }
        try {
            await this.tmux(['split-window', '-t', pane.id, direction === 'h' ? '-h' : '-v']);
            this.clearCache(); // Clear cache after modification
            const directionText = direction === 'h' ? 'horizontally' : 'vertically';
            vscode.window.showInformationMessage(`Split pane ${directionText}`);
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('pane not found')) {
                vscode.window.showErrorMessage(`Target pane ${pane.sessionName}:${pane.windowIndex}.${pane.index} not found`);
            }
            else {
                vscode.window.showErrorMessage(`Failed to split pane: ${errorMessage}`);
            }
            throw error;
        }
    }
}
exports.TmuxService = TmuxService;
//# sourceMappingURL=tmuxService.js.map