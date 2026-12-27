export interface TmuxPane {
    id: string;
    sessionId: string;
    windowId: string;
    sessionName: string;
    windowIndex: string;
    index: string;
    command: string;
    currentPath: string;
    isActive: boolean;
    pid: number;
}

export interface TmuxWindow {
    id: string;
    sessionId: string;
    sessionName: string;
    index: string;
    name: string;
    isActive: boolean;
    panes: TmuxPane[];
}

export interface TmuxSession {
    id: string;
    name: string;
    isAttached: boolean;
    created: string;
    lastActivity: string;
    windows: TmuxWindow[];
}