import React, { useState, useEffect, useRef } from 'react';
import {
  Users,
  MessageSquare,
  Eye,
  Paintbrush,
  Send,
  ChevronDown,
  ChevronUp,
  Settings2,
  X,
  Loader2,
  BookmarkPlus,
  Share2,
} from 'lucide-react';
import type { BrushSettings } from '../types/editor';
import type {
  CollabChatMessage,
  CollabPeer,
  CollabRole,
  CollabSharedBrushSnapshot,
  ConnectionStatus,
  SessionHostInfo,
} from '../types/multiplayer';
import { peerIdEquals } from '../utils/collabPermissions';

export interface CollabRoomOverlayProps {
  isConnected: boolean;
  isReconnecting?: boolean;
  connectionStatus?: ConnectionStatus;
  myRole?: CollabRole;
  hostInfo: SessionHostInfo | null;
  myPeer: CollabPeer;
  peers: CollabPeer[];
  chatMessages: CollabChatMessage[];
  unreadChatCount: number;
  onSendChatMessage: (text: string) => boolean;
  onChatVisibilityChange?: (visible: boolean) => void;
  followingPeerId: string | number | null;
  onToggleFollowPeer: (peerId: string | number) => void;
  onStopFollowing: () => void;
  grabbingPeerId: string | number | null;
  onGrabPeerBrush: (peerId: string | number) => void;
  onTrySharedBrush: (snapshot: Omit<CollabSharedBrushSnapshot, 'updatedAt'>) => void;
  onShareMyBrush: () => void;
  activeGrabbedBrush: {
    peerId: string | number;
    peerName: string;
    brushName: string;
    settings: BrushSettings;
  } | null;
  onSaveGrabbedBrush: () => void;
  onDismissGrabbedBrush: () => void;
  onOpenHostModal: () => void;
  isWebtoonMode?: boolean;
}

function formatChatTime(ts: number): string {
  try {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  } catch {
    return '';
  }
}

export const CollabRoomOverlay: React.FC<CollabRoomOverlayProps> = React.memo(
  ({
    isConnected,
    isReconnecting = false,
    myRole = 'editor',
    hostInfo,
    myPeer,
    peers,
    chatMessages,
    unreadChatCount,
    onSendChatMessage,
    onChatVisibilityChange,
    followingPeerId,
    onToggleFollowPeer,
    onStopFollowing,
    grabbingPeerId,
    onGrabPeerBrush,
    onTrySharedBrush,
    onShareMyBrush,
    activeGrabbedBrush,
    onSaveGrabbedBrush,
    onDismissGrabbedBrush,
    onOpenHostModal,
    isWebtoonMode = false,
  }) => {
    const [isMinimized, setIsMinimized] = useState(false);
    const [activeTab, setActiveTab] = useState<'participants' | 'chat'>('participants');
    const [chatDraft, setChatDraft] = useState('');

    const chatEndRef = useRef<HTMLDivElement | null>(null);
    const chatInputRef = useRef<HTMLInputElement | null>(null);

    const isVisible = isConnected || isReconnecting;
    const isChatCurrentlyOpen = isVisible && !isMinimized && activeTab === 'chat';

    useEffect(() => {
      onChatVisibilityChange?.(isChatCurrentlyOpen);
      return () => {
        onChatVisibilityChange?.(false);
      };
    }, [isChatCurrentlyOpen, onChatVisibilityChange]);

    // Auto-scroll to newest chat message while chat tab is open
    useEffect(() => {
      if (isChatCurrentlyOpen && chatEndRef.current && typeof chatEndRef.current.scrollIntoView === 'function') {
        chatEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }
    }, [chatMessages.length, isChatCurrentlyOpen]);

    if (!isVisible) return null;

    const followingPeer =
      followingPeerId !== null
        ? peers.find((p) => peerIdEquals(p.id, followingPeerId)) || null
        : null;

    const roomTitle = hostInfo?.roomName || 'Collab Room';
    const totalCount = peers.length + 1;
    const topOffsetClass = isWebtoonMode ? 'top-12' : 'top-3';

    const handleSendSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = chatDraft.trim();
      if (!trimmed || !isConnected) return;
      if (onSendChatMessage(trimmed)) {
        setChatDraft('');
      }
    };

    const handleChatInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        chatInputRef.current?.blur();
        return;
      }
      // Keep single-key drawing/navigation shortcuts from firing while typing in room chat
      e.stopPropagation();
    };

    return (
      <>
        {/* Subtle Viewport Frame Halo & Top-Center Banner while Following a Participant's Camera */}
        {followingPeer && (
          <>
            <div
              data-testid="collab-follow-frame"
              className="pointer-events-none absolute inset-0 z-30 border-2 transition-colors"
              style={{ borderColor: `${followingPeer.color}88` }}
            />
            <div
              data-testid="collab-follow-banner"
              className="absolute top-3 left-1/2 -translate-x-1/2 z-35 flex items-center gap-2 rounded-full border border-[#2f2f2f] bg-[#181818]/95 backdrop-blur-md px-3 py-1.5 text-[11px] text-[#e5e5e5] shadow-[0_8px_28px_rgba(0,0,0,0.65)] select-none"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0 animate-pulse"
                style={{ backgroundColor: followingPeer.color }}
              />
              <Eye className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
              <span className="font-medium whitespace-nowrap">
                Following <span className="text-white">{followingPeer.name}</span>&apos;s camera
              </span>
              <span className="text-[10px] text-[#8a8a8a] hidden sm:inline whitespace-nowrap">
                · Pan/zoom to exit
              </span>
              <button
                type="button"
                data-testid="collab-stop-follow-btn"
                onClick={onStopFollowing}
                className="ml-1 rounded-full bg-[#2c2c2c] hover:bg-[#3a3a3a] px-2 py-0.5 text-[10px] font-medium text-[#e5e5e5] transition-colors cursor-pointer"
              >
                Stop
              </button>
            </div>
          </>
        )}

        {/* Floating Room Overlay (Participants, Follow Camera, Grab Brush, Built-in Text Chat) */}
        <aside
          data-testid="collab-room-overlay"
          data-collab-overlay="true"
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
          className={`absolute ${topOffsetClass} right-3 z-35 select-none`}
        >
          {isMinimized ? (
            <div
              data-testid="collab-room-pill"
              className="flex items-center gap-1.5 rounded-full border border-[#2f2f2f] bg-[#1a1a1a]/95 backdrop-blur-md px-2.5 py-1.5 text-[11px] text-[#e5e5e5] shadow-[0_10px_30px_rgba(0,0,0,0.65)]"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isReconnecting ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'
                }`}
              />
              <button
                type="button"
                onClick={() => setIsMinimized(false)}
                className="max-w-28 truncate font-medium text-[#e5e5e5] hover:text-white cursor-pointer"
                title="Expand Room Overlay"
              >
                {roomTitle}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('participants');
                  setIsMinimized(false);
                }}
                title="Show Participants"
                className="flex items-center gap-1 rounded-full bg-[#262626] hover:bg-[#323232] px-1.5 py-0.5 text-[10px] font-mono text-[#d4d4d4] transition-colors cursor-pointer"
              >
                <Users className="w-3 h-3 text-[var(--accent)]" />
                <span>{totalCount}</span>
              </button>
              <button
                type="button"
                data-testid="collab-pill-chat-btn"
                onClick={() => {
                  setActiveTab('chat');
                  setIsMinimized(false);
                }}
                title="Open Room Chat"
                className="relative flex items-center gap-1 rounded-full bg-[#262626] hover:bg-[#323232] px-1.5 py-0.5 text-[10px] text-[#d4d4d4] transition-colors cursor-pointer"
              >
                <MessageSquare className="w-3 h-3" />
                {unreadChatCount > 0 && (
                  <span
                    data-testid="collab-unread-badge"
                    className="rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] px-1 text-[9px] font-bold leading-tight"
                  >
                    {unreadChatCount > 99 ? '99+' : unreadChatCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                data-testid="collab-expand-btn"
                onClick={() => setIsMinimized(false)}
                aria-label="Expand Room Overlay"
                title="Expand Room Overlay"
                className="w-5 h-5 rounded-full flex items-center justify-center text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2c2c2c] transition-colors cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="w-72 rounded-lg border border-[#2f2f2f] bg-[#1a1a1a]/95 backdrop-blur-md text-[#e5e5e5] shadow-[0_14px_40px_rgba(0,0,0,0.75)] overflow-hidden flex flex-col">
              {/* Overlay Header */}
              <div className="h-9 px-2.5 flex items-center justify-between gap-2 border-b border-[#2a2a2a] bg-[#141414]/90">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isReconnecting ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'
                    }`}
                  />
                  <span className="text-[11px] font-semibold text-[#e5e5e5] truncate">
                    {isReconnecting ? 'Reconnecting...' : roomTitle}
                  </span>
                  <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#252525] text-[#9a9a9a] shrink-0">
                    {myRole}
                  </span>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={onOpenHostModal}
                    title="Room Settings & Invite Link"
                    aria-label="Room Settings & Invite Link"
                    className="w-6 h-6 rounded flex items-center justify-center text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2a2a2a] transition-colors cursor-pointer"
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="collab-minimize-btn"
                    onClick={() => setIsMinimized(true)}
                    title="Minimize Room Overlay"
                    aria-label="Minimize Room Overlay"
                    className="w-6 h-6 rounded flex items-center justify-center text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2a2a2a] transition-colors cursor-pointer"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Active Grabbed Brush Banner (1-Click Save to Custom Brushes) */}
              {activeGrabbedBrush && (
                <div
                  data-testid="collab-active-grabbed-brush"
                  className="px-2.5 py-1.5 bg-[var(--accent-subtle)] border-b border-[var(--accent-border)] flex items-center justify-between gap-2 text-[10px]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Paintbrush className="w-3 h-3 text-[var(--accent)] shrink-0" />
                    <span className="truncate text-[#e5e5e5]">
                      Trying <span className="font-medium">{activeGrabbedBrush.peerName}</span>&apos;s{' '}
                      <span className="font-semibold text-white">{activeGrabbedBrush.brushName}</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      data-testid="collab-save-grabbed-brush-btn"
                      onClick={onSaveGrabbedBrush}
                      title="Save this brush permanently to your Custom Brushes"
                      className="flex items-center gap-1 rounded bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90 px-1.5 py-0.5 text-[10px] font-medium transition-opacity cursor-pointer"
                    >
                      <BookmarkPlus className="w-3 h-3" />
                      <span>Save</span>
                    </button>
                    <button
                      type="button"
                      onClick={onDismissGrabbedBrush}
                      aria-label="Dismiss grabbed brush banner"
                      className="p-0.5 rounded text-[#9a9a9a] hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}

              {/* Tab Bar: Participants & Built-in Text Chat */}
              <div className="grid grid-cols-2 border-b border-[#2a2a2a] bg-[#161616] p-0.5 gap-0.5">
                <button
                  type="button"
                  data-testid="collab-tab-participants"
                  onClick={() => setActiveTab('participants')}
                  className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    activeTab === 'participants'
                      ? 'bg-[#2a2a2a] text-[#f0f0f0]'
                      : 'text-[#8a8a8a] hover:text-[#d4d4d4]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Participants ({totalCount})</span>
                </button>
                <button
                  type="button"
                  data-testid="collab-tab-chat"
                  onClick={() => setActiveTab('chat')}
                  className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    activeTab === 'chat'
                      ? 'bg-[#2a2a2a] text-[#f0f0f0]'
                      : 'text-[#8a8a8a] hover:text-[#d4d4d4]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Chat</span>
                  {unreadChatCount > 0 && (
                    <span
                      data-testid="collab-unread-badge"
                      className="rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] px-1.5 text-[9px] font-bold leading-4"
                    >
                      {unreadChatCount > 99 ? '99+' : unreadChatCount}
                    </span>
                  )}
                </button>
              </div>

              {/* Tab Content */}
              {activeTab === 'participants' ? (
                <div className="max-h-64 overflow-y-auto divide-y divide-[#242424]">
                  {/* Local User Row + Quick Share Brush */}
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2 bg-[#181818]/60">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: myPeer.color }}
                      />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-[#e5e5e5] truncate">
                          {myPeer.name} <span className="text-[#8a8a8a] font-normal">(You)</span>
                        </div>
                        <div className="text-[9px] text-[#7a7a7a] capitalize">{myRole}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="collab-share-my-brush-btn"
                      onClick={onShareMyBrush}
                      disabled={!isConnected}
                      title="Share your active brush (tip & texture) with everyone in the room"
                      className="flex items-center gap-1 rounded border border-[#2f2f2f] bg-[#222222] hover:bg-[#2d2d2d] hover:border-[#3f3f3f] disabled:opacity-40 px-2 py-1 text-[10px] font-medium text-[#d4d4d4] hover:text-white transition-colors shrink-0 cursor-pointer"
                    >
                      <Share2 className="w-3 h-3 text-[var(--accent)]" />
                      <span>Share Brush</span>
                    </button>
                  </div>

                  {/* Remote Participants (Click to Follow Camera + 1-Click Grab Brush) */}
                  {peers.length === 0 ? (
                    <div className="px-3 py-5 text-center space-y-2">
                      <p className="text-[11px] text-[#8a8a8a]">
                        Waiting for other artists to join...
                      </p>
                      <button
                        type="button"
                        onClick={onOpenHostModal}
                        className="rounded border border-[#2f2f2f] bg-[#222222] hover:bg-[#2d2d2d] px-2.5 py-1 text-[10px] font-medium text-[#d4d4d4] transition-colors cursor-pointer"
                      >
                        Copy Invite Link / Code
                      </button>
                    </div>
                  ) : (
                    peers.map((peer) => {
                      const isFollowing =
                        followingPeerId !== null && peerIdEquals(followingPeerId, peer.id);
                      const isGrabbing =
                        grabbingPeerId !== null && peerIdEquals(grabbingPeerId, peer.id);
                      const peerRoleLabel = peer.isHost
                        ? 'Host'
                        : peer.role === 'viewer'
                          ? 'Viewer'
                          : 'Editor';

                      return (
                        <div
                          key={peer.id}
                          data-testid={`collab-participant-row-${peer.id}`}
                          className={`flex items-center justify-between gap-1.5 px-2.5 py-2 transition-colors ${
                            isFollowing ? 'bg-[var(--accent-subtle)]' : 'hover:bg-[#222222]/70'
                          }`}
                        >
                          {/* Clicking participant toggles Follow Camera */}
                          <button
                            type="button"
                            data-testid={`collab-follow-peer-${peer.id}`}
                            onClick={() => onToggleFollowPeer(peer.id)}
                            disabled={!isConnected}
                            title={
                              isFollowing
                                ? `Stop following ${peer.name}'s camera`
                                : `Click to follow ${peer.name}'s camera in real time`
                            }
                            className="flex-1 min-w-0 flex items-center gap-2 text-left rounded py-0.5 px-1 -ml-1 hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <div className="relative shrink-0">
                              <span
                                className="block w-2.5 h-2.5 rounded-full"
                                style={{ backgroundColor: peer.color }}
                              />
                              {peer.isDrawing && (
                                <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-medium text-[#e5e5e5] truncate">
                                  {peer.name}
                                </span>
                                <span className="text-[9px] font-mono text-[#7a7a7a] shrink-0">
                                  {peerRoleLabel}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 text-[9px] truncate">
                                {isFollowing ? (
                                  <span className="text-[var(--accent)] font-medium flex items-center gap-1">
                                    <Eye className="w-2.5 h-2.5 shrink-0" />
                                    <span>Following camera</span>
                                  </span>
                                ) : peer.activeBrushName ? (
                                  <span className="text-[#8a8a8a] truncate">
                                    {peer.activeBrushName} · Click to follow
                                  </span>
                                ) : (
                                  <span className="text-[#7a7a7a] flex items-center gap-1">
                                    <Eye className="w-2.5 h-2.5 shrink-0 opacity-70" />
                                    <span>Follow camera</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>

                          {/* 1-Click "Try This User's Brush" Button */}
                          <button
                            type="button"
                            data-testid={`collab-grab-brush-${peer.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onGrabPeerBrush(peer.id);
                            }}
                            disabled={!isConnected || isGrabbing}
                            title={`Try ${peer.name}'s Brush`}
                            aria-label={`Try ${peer.name}'s Brush`}
                            className="flex items-center gap-1 rounded border border-[#2f2f2f] bg-[#222222] hover:bg-[#2e2e2e] hover:border-[var(--accent-border)] disabled:opacity-50 px-2 py-1 text-[10px] font-medium text-[#d4d4d4] hover:text-white transition-colors shrink-0 cursor-pointer"
                          >
                            {isGrabbing ? (
                              <Loader2 className="w-3 h-3 animate-spin text-[var(--accent)]" />
                            ) : (
                              <Paintbrush className="w-3 h-3 text-[var(--accent)]" />
                            )}
                            <span>Try Brush</span>
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              ) : (
                /* Built-in Room Text Chat */
                <div className="flex flex-col">
                  <div
                    data-testid="collab-chat-messages"
                    className="h-56 overflow-y-auto px-2.5 py-2 space-y-2 bg-[#141414]/60"
                  >
                    {chatMessages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center px-4 text-[#7a7a7a] space-y-1">
                        <MessageSquare className="w-5 h-5 opacity-40" />
                        <p className="text-[11px]">No messages yet</p>
                        <p className="text-[10px] text-[#666666]">
                          Chat with desktop &amp; browser guests right here on the canvas.
                        </p>
                      </div>
                    ) : (
                      chatMessages.map((msg) => (
                        <div
                          key={msg.id}
                          data-testid="collab-chat-message-item"
                          className={`rounded-md px-2.5 py-1.5 text-[11px] ${
                            msg.isLocal
                              ? 'bg-[var(--accent-subtle)] border border-[var(--accent-border)]'
                              : 'bg-[#202020] border border-[#2a2a2a]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: msg.senderColor }}
                              />
                              <span className="font-semibold text-[10px] text-[#e5e5e5] truncate">
                                {msg.isLocal ? `${msg.senderName} (You)` : msg.senderName}
                              </span>
                            </div>
                            <span className="text-[9px] font-mono text-[#7a7a7a] shrink-0">
                              {formatChatTime(msg.timestamp)}
                            </span>
                          </div>
                          {msg.sharedBrush ? (
                            <div className="mt-1 flex items-center justify-between gap-2 rounded bg-[#161616]/90 border border-[#2c2c2c] px-2 py-1.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <Paintbrush className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                                <span className="text-[11px] font-medium text-[#e5e5e5] truncate">
                                  {msg.sharedBrush.brushName}
                                </span>
                              </div>
                              {!msg.isLocal && (
                                <button
                                  type="button"
                                  data-testid={`collab-chat-try-brush-${msg.id}`}
                                  onClick={() => onTrySharedBrush(msg.sharedBrush!)}
                                  className="rounded bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90 px-2 py-0.5 text-[10px] font-medium shrink-0 transition-opacity cursor-pointer"
                                >
                                  Try Brush
                                </button>
                              )}
                            </div>
                          ) : (
                            <p className="text-[#d8d8d8] leading-snug break-words whitespace-pre-wrap select-text">
                              {msg.text}
                            </p>
                          )}
                        </div>
                      ))
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Chat Composer */}
                  <form
                    onSubmit={handleSendSubmit}
                    className="p-2 border-t border-[#2a2a2a] bg-[#161616] flex items-center gap-1.5"
                  >
                    <input
                      ref={chatInputRef}
                      type="text"
                      data-testid="collab-chat-input"
                      value={chatDraft}
                      onChange={(e) => setChatDraft(e.target.value)}
                      onKeyDown={handleChatInputKeyDown}
                      disabled={!isConnected}
                      maxLength={1000}
                      placeholder={isConnected ? 'Message room...' : 'Reconnecting...'}
                      className="flex-1 min-w-0 rounded border border-[#2c2c2c] bg-[#111111] px-2.5 py-1.5 text-[11px] text-[#e5e5e5] placeholder-[#666666] focus:border-[var(--accent-border)] focus:outline-hidden disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={onShareMyBrush}
                      disabled={!isConnected}
                      title="Share your current brush to chat"
                      aria-label="Share your current brush to chat"
                      className="w-7 h-7 rounded border border-[#2c2c2c] bg-[#202020] hover:bg-[#2c2c2c] disabled:opacity-40 flex items-center justify-center text-[#9a9a9a] hover:text-[var(--accent)] transition-colors shrink-0 cursor-pointer"
                    >
                      <Paintbrush className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="submit"
                      data-testid="collab-chat-send-btn"
                      disabled={!isConnected || !chatDraft.trim()}
                      title="Send message (Enter)"
                      aria-label="Send message"
                      className="w-7 h-7 rounded bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40 flex items-center justify-center transition-opacity shrink-0 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              )}
            </div>
          )}
        </aside>
      </>
    );
  }
);

CollabRoomOverlay.displayName = 'CollabRoomOverlay';
