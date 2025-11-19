import { useCallback, useMemo, useEffect, useRef } from 'react';
import ReactFlow, {
  Node,
  Edge,
  Connection,
  useNodesState,
  useEdgesState,
  Controls,
  Background,
  MiniMap,
  BackgroundVariant,
} from 'reactflow';
import 'reactflow/dist/style.css';

import EmailBlockNode from './EmailBlockNode';
import UndoRedoControls from './UndoRedoControls';
import useUndoRedo from '@/react-app/hooks/useUndoRedo';
import { EmailBlock, Connection as DBConnection, BLOCK_TYPE_CONFIG, CONDITION_TYPE_CONFIG } from '@/shared/types';

const nodeTypes = {
  emailBlock: EmailBlockNode,
};

interface FlowBuilderProps {
  blocks: EmailBlock[];
  connections: DBConnection[];
  onUpdateBlock: (blockId: string, updates: { position_x: number; position_y: number }) => void;
  onEditBlock: (block: EmailBlock) => void;
  onDeleteBlock: (blockId: string) => void;
  onDuplicateBlock: (block: EmailBlock) => void;
  onCreateConnection: (sourceId: string, targetId: string) => void;
  onDeleteConnection: (connectionId: string) => void;
}

interface FlowState {
  blocks: EmailBlock[];
  connections: DBConnection[];
}

export default function FlowBuilder({
  blocks,
  connections,
  onUpdateBlock,
  onEditBlock,
  onDeleteBlock,
  onDuplicateBlock,
  onCreateConnection,
  onDeleteConnection,
}: FlowBuilderProps) {
  // Initialize undo/redo state
  const {
    state: flowState,
    setState: setFlowState,
    undo,
    redo,
    canUndo,
    canRedo,
    reset,
    hasUnsavedChanges
  } = useUndoRedo<FlowState>({
    blocks: blocks || [],
    connections: connections || [],
  });

  // Track initialization on mount only
  const initializedRef = useRef(false);

  useEffect(() => {
    // On initial load, sync parent blocks/connections to undo/redo state
    if (!initializedRef.current) {
      const newState = {
        blocks: blocks || [],
        connections: connections || [],
      };
      reset(newState);
      initializedRef.current = true;
    }
    // Do NOT sync blocks back to flowState after initial load.
    // flowState is the source of truth for undo/redo history.
  }, []);

  // Sync content changes from API back into flowState without reverting undo/redo
  // This ensures edits made in the modal appear immediately
  useEffect(() => {
    if (!initializedRef.current) return; // Skip during initial load
    
    setFlowState((prevState) => {
      // Sync existing blocks with updated content
      const updatedBlocks = prevState.blocks.map((flowBlock) => {
        const apiBlock = blocks.find(b => b.id === flowBlock.id);
        if (!apiBlock) return flowBlock; // Block was deleted (handled by handleDeleteBlock)
        
        // If block exists in API but has different content, merge the new content
        if (JSON.stringify(apiBlock) !== JSON.stringify(flowBlock)) {
          // Merge API content but keep flowState positions
          return {
            ...apiBlock,
            position_x: flowBlock.position_x,
            position_y: flowBlock.position_y,
          };
        }
        return flowBlock;
      });

      // Add any new blocks from API that don't exist in flowState yet
      const existingBlockIds = new Set(updatedBlocks.map(b => b.id));
      const newBlocksFromAPI = blocks.filter(apiBlock => !existingBlockIds.has(apiBlock.id));
      const blocksWithNewAdditions = [...updatedBlocks, ...newBlocksFromAPI];

      // Also sync connections
      const updatedConnections = prevState.connections.map((flowConn) => {
        const apiConn = connections.find(c => c.id === flowConn.id);
        return apiConn || flowConn; // Use API version if available
      });

      // Add any new connections from API
      const existingConnectionIds = new Set(updatedConnections.map(c => c.id));
      const newConnectionsFromAPI = connections.filter(apiConn => !existingConnectionIds.has(apiConn.id));
      const connectionsWithNewAdditions = [...updatedConnections, ...newConnectionsFromAPI];

      // Check if anything actually changed
      if (
        JSON.stringify(blocksWithNewAdditions) !== JSON.stringify(prevState.blocks) ||
        JSON.stringify(connectionsWithNewAdditions) !== JSON.stringify(prevState.connections)
      ) {
        return {
          blocks: blocksWithNewAdditions,
          connections: connectionsWithNewAdditions,
        };
      }
      
      return prevState;
    });
  }, [blocks, connections]);

  // Use flow state for current blocks and connections
  const currentBlocks = flowState.blocks;
  const currentConnections = flowState.connections;
  // Track if we're in the middle of applying undo/redo to prevent backend sync
  const isApplyingHistoryRef = useRef(false);

  // Handle block deletion with undo/redo
  const handleDeleteBlock = useCallback((blockId: string) => {
    setFlowState((prevState) => ({
      blocks: prevState.blocks.filter(block => block.id !== blockId),
      connections: prevState.connections.filter(conn => 
        conn.source_block_id !== blockId && conn.target_block_id !== blockId
      ),
    }));
    
    // Only call backend API if not applying undo/redo
    if (!isApplyingHistoryRef.current) {
      onDeleteBlock(blockId);
    }
  }, [setFlowState, onDeleteBlock]);

  // Handle connection deletion with undo/redo
  const handleDeleteConnection = useCallback((connectionId: string) => {
    setFlowState((prevState) => ({
      ...prevState,
      connections: prevState.connections.filter(conn => conn.id !== connectionId),
    }));
    
    // Only call backend API if not applying undo/redo
    if (!isApplyingHistoryRef.current) {
      onDeleteConnection(connectionId);
    }
  }, [setFlowState, onDeleteConnection]);

  // Override undo/redo to set the flag
  const handleUndo = useCallback(() => {
    isApplyingHistoryRef.current = true;
    undo();
    setTimeout(() => {
      isApplyingHistoryRef.current = false;
    }, 0);
  }, [undo]);

  const handleRedo = useCallback(() => {
    isApplyingHistoryRef.current = true;
    redo();
    setTimeout(() => {
      isApplyingHistoryRef.current = false;
    }, 0);
  }, [redo]);

  // Handle keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'z' && !event.shiftKey) {
        event.preventDefault();
        if (canUndo) {
          handleUndo();
        }
      }
      if (((event.ctrlKey || event.metaKey) && event.key === 'y') || 
          ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key === 'Z')) {
        event.preventDefault();
        if (canRedo) {
          handleRedo();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo, canUndo, canRedo]);

  // Convert blocks to React Flow nodes
  // Use only flowState (undo/redo source) for display - positions and block visibility
  const nodes: Node[] = useMemo(() => 
    currentBlocks.map((block) => {
      return {
        id: block.id,
        type: 'emailBlock',
        position: { x: block.position_x, y: block.position_y },
        data: {
          ...block,
          onEdit: onEditBlock,
          onDelete: handleDeleteBlock,
          onDuplicate: onDuplicateBlock,
        },
      };
    }),
    [currentBlocks, onEditBlock, handleDeleteBlock, onDuplicateBlock]
  );

  // Convert connections to React Flow edges
  const edges: Edge[] = useMemo(() => 
    currentConnections.map((connection) => {
      const conditionConfig = CONDITION_TYPE_CONFIG[connection.condition_type as keyof typeof CONDITION_TYPE_CONFIG];
      
      // Use custom label if available, otherwise fall back to condition label
      let displayLabel = undefined;
      if (connection.custom_label?.trim()) {
        displayLabel = connection.custom_label.trim();
      } else if (connection.condition_type !== 'default') {
        displayLabel = conditionConfig?.label || connection.condition_type;
      }
      
      return {
        id: connection.id,
        source: connection.source_block_id,
        target: connection.target_block_id,
        type: 'smoothstep',
        animated: connection.condition_type !== 'default' || !!connection.custom_label,
        style: {
          stroke: connection.custom_label ? '#8b5cf6' : // Purple for custom labels
                  connection.condition_type === 'default' ? '#6366f1' : 
                  connection.condition_type.includes('not') ? '#ef4444' : '#10b981',
          strokeWidth: 2,
        },
        label: displayLabel,
        labelStyle: {
          fontSize: 11,
          fontWeight: 500,
          color: connection.custom_label ? '#8b5cf6' : conditionConfig?.color || '#6b7280'
        },
        labelBgStyle: {
          fill: '#ffffff',
          fillOpacity: 0.9,
          rx: 4,
          ry: 4,
        },
      };
    }),
    [currentConnections]
  );

  const [reactFlowNodes, setNodes, onNodesChange] = useNodesState(nodes);
  const [reactFlowEdges, setEdges, onEdgesChange] = useEdgesState(edges);

  // Update nodes when blocks change
  useEffect(() => {
    setNodes(nodes);
  }, [nodes, setNodes]);

  // Update edges when connections change
  useEffect(() => {
    setEdges(edges);
  }, [edges, setEdges]);

  // Handle node position changes with undo/redo
  const onNodeDragStop = useCallback((_event: React.MouseEvent, node: Node) => {
    setFlowState((prevState) => ({
      ...prevState,
      blocks: prevState.blocks.map(block => 
        block.id === node.id
          ? { ...block, position_x: Math.round(node.position.x), position_y: Math.round(node.position.y) }
          : block
      ),
    }));
    onUpdateBlock(node.id, {
      position_x: Math.round(node.position.x),
      position_y: Math.round(node.position.y),
    });
  }, [setFlowState, onUpdateBlock]);

  // Handle new connections
  const onConnect = useCallback((params: Connection) => {
    if (params.source && params.target) {
      onCreateConnection(params.source, params.target);
    }
  }, [onCreateConnection]);

  // Handle edge deletion
  const onEdgeDoubleClick = useCallback((event: React.MouseEvent, edge: Edge) => {
    event.preventDefault();
    handleDeleteConnection(edge.id);
  }, [handleDeleteConnection]);

  // Generate minimap node colors
  const getMiniMapNodeColor = (node: Node) => {
    const block = currentBlocks.find(b => b.id === node.id);
    if (!block) return '#gray';
    const config = BLOCK_TYPE_CONFIG[block.type];
    return config.borderColor.includes('blue') ? '#3b82f6' :
           config.borderColor.includes('green') ? '#10b981' :
           config.borderColor.includes('purple') ? '#8b5cf6' :
           config.borderColor.includes('orange') ? '#f59e0b' :
           config.borderColor.includes('red') ? '#ef4444' :
           config.borderColor.includes('yellow') ? '#eab308' :
           config.borderColor.includes('pink') ? '#ec4899' : '#6b7280';
  };

  return (
    <div className="flex-1 h-full bg-gray-50">
      <ReactFlow
        nodes={reactFlowNodes}
        edges={reactFlowEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStop={onNodeDragStop}
        onEdgeDoubleClick={onEdgeDoubleClick}
        nodeTypes={nodeTypes}
        fitView={currentBlocks.length === 0}
        fitViewOptions={{ padding: 50 }}
        minZoom={0.1}
        maxZoom={2}
        defaultViewport={{ x: 0, y: 0, zoom: 0.8 }}
        connectionLineStyle={{
          stroke: '#6366f1',
          strokeWidth: 2,
        }}
        snapToGrid
        snapGrid={[20, 20]}
      >
        {/* Undo/Redo Controls */}
        <div className="absolute top-4 left-4 z-10">
          <UndoRedoControls
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={handleUndo}
            onRedo={handleRedo}
            hasUnsavedChanges={hasUnsavedChanges}
          />
        </div>
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1}
          color="#e5e7eb"
        />
        
        <Controls
          showZoom
          showFitView
          showInteractive
          position="bottom-right"
          className="bg-white border border-gray-200 rounded-lg shadow-lg"
        />
        
        <MiniMap
          nodeColor={getMiniMapNodeColor}
          nodeStrokeWidth={3}
          pannable
          zoomable
          position="top-right"
          className="bg-white border border-gray-200 rounded-lg shadow-lg"
        />
      </ReactFlow>

      {/* Instructions Overlay */}
      {currentBlocks.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-center p-8 bg-white rounded-2xl shadow-lg border-2 border-dashed border-gray-300 max-w-md">
            <div className="text-6xl mb-4">📧</div>
            <h3 className="text-xl font-bold text-gray-900 mb-2">
              Start Building Your Email Sequence
            </h3>
            <p className="text-gray-600 mb-4">
              Click on email blocks in the sidebar to add them to your flow. Connect them by dragging from the bottom handle to create your sequence.
            </p>
            <div className="text-sm text-gray-500 space-y-1">
              <p>💡 Tip: Double-click blocks to edit their content</p>
              <p>💡 Tip: Double-click connections to delete them</p>
              <p>💡 Tip: Drag to connect blocks together</p>
              <p>💡 Tip: Drag blocks to rearrange them</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
