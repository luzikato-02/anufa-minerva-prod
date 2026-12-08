import { GizmoHelper, GizmoViewcube, GizmoViewport, OrbitControls, Text } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { Loader2, Minus, Plus, RotateCcw, TriangleAlert } from 'lucide-react';
import { type ComponentRef, type RefObject, Suspense, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';

type Controls = ComponentRef<typeof OrbitControls>;

// ── types ─────────────────────────────────────────────────────────────────────

export type SideName = 'AI' | 'AO' | 'BI' | 'BO';
export type RowName  = 'A' | 'B' | 'C' | 'D' | 'E';

export interface BatchPosition { side: SideName; column: number; row: RowName; }

interface BatchItem {
    batch: string; net_weight: number; creel_side: string;
    creel_from: string; creel_to: string; count: number;
    material: string | null; positions: BatchPosition[];
    custom?: Record<string, string>;
}

interface FinishedPosition {
    side: string; column: number; row: string; meters: number;
}

interface HoverInfo {
    batch: string; net_weight: number; material: string | null;
    creel_side: string; creel_from: string; creel_to: string; count: number;
    posIdx: number; totalPos: number;
    posSide: SideName; posCol: number; posRow: RowName;
    isFinishedEarlier: boolean; finishedMeters?: number;
    custom: Record<string, string>;
    colorHex: string; loaded: number;
    screenX: number; screenY: number;
}

export interface ClickInfo {
    pos: BatchPosition;
    currentBatch: string | null;
    screenX: number;
    screenY: number;
}

// ── layout ────────────────────────────────────────────────────────────────────
//
//  From the actual photo: two long parallel racks facing each other, aisle between.
//  Each rack has one face toward the aisle (inner) and one facing outward (outer).
//
//  Looking from aisle end toward the racks:
//    [BO outer]─[■ Rack B frame ■]─[BI inner]   AISLE   [AI inner]─[■ Rack A frame ■]─[AO outer]
//
//  z-axis: aisle at z=0, Rack A toward +z, Rack B toward -z (right when viewed from +X)

/** Longest creel drawn. Shorter creel types drop columns from the far (left) end; column 1 stays put. */
export const COLS = 110;
const ROWS: RowName[] = ['A', 'B', 'C', 'D', 'E'];
const SIDES: SideName[] = ['AO', 'AI', 'BI', 'BO'];

// Spacing between adjacent bobbins
const COL_PITCH = 1.0;   // x spacing per column
const ROW_PITCH = 1.25;  // y spacing per row

// Vertical row positions (E at bottom, A at top)
const ROW_Y: Record<RowName, number> = {
    A: ROW_PITCH * 4, B: ROW_PITCH * 3, C: ROW_PITCH * 2, D: ROW_PITCH * 1, E: 0,
};

// Column → world-space x. Reversed so column 1 is at the right end and the last column at the left.
const colX = (col: number) => (COLS + 1 - col) * COL_PITCH;

// Camera target (middle of the creel, middle row) and the preset positions it can jump to.
const camX = (cols: number) => (colX(1) + colX(cols)) / 2;
const CAM_Y = ROW_Y['C'];
type CameraView = 'front' | 'top' | 'iso' | 'default';
const cameraPos = (view: CameraView, cx: number): [number, number, number] => ({
    default: [cx, 22, 80],
    front:   [cx, CAM_Y, 95],
    top:     [cx, 130, 0.01], // a hair off the pole so OrbitControls keeps its up direction
    iso:     [cx + 55, 45, 75],
} as Record<CameraView, [number, number, number]>)[view];

// Rack centre z-positions — Rack A at +z, Rack B at -z (right when viewed from +X)
const RACK_A_Z = +4.5;
const RACK_B_Z = -4.5;

// Bobbin face z positions (sticking out from each rack face).
// Rack A is at +z so its outer face is further +z and inner face is closer to 0.
// Rack B is at -z so its outer face is further -z and inner face is closer to 0.
const SIDE_Z: Record<SideName, number> = {
    AO: RACK_A_Z + 1.8,   // outer face of Rack A  (+6.3)
    AI: RACK_A_Z - 1.8,   // inner face of Rack A  (+2.7)  (toward aisle)
    BI: RACK_B_Z + 1.8,   // inner face of Rack B  (-2.7)  (toward aisle)
    BO: RACK_B_Z - 1.8,   // outer face of Rack B  (-6.3)
};

// Bobbin geometry sizes (large, realistic yarn packages)
const BOB_R  = 0.42;   // radius of main yarn body
const BOB_H  = 0.70;   // length along peg axis (z)
const FLG_R  = 0.48;   // flange (end-cap) radius — slightly larger for visible edge
const FLG_H  = 0.07;   // flange thickness
const PEG_R  = 0.045;  // spindle peg radius
const PEG_H  = 2.8;    // peg total length (extends well beyond bobbin)

const HALF_BOB = BOB_H / 2;
const HALF_FLG = FLG_H / 2;
const FLG_OFFSET = HALF_BOB + HALF_FLG;

// Base flange z-offset per side: toward the rack frame (not outward).
// AO at z=+6.3, rack at z=+4.5 → -z toward rack.
// AI at z=+2.7, rack at z=+4.5 → +z toward rack.
// BI at z=-2.7, rack at z=-4.5 → -z toward rack.
// BO at z=-6.3, rack at z=-4.5 → +z toward rack.
const BASE_FLG_ZOFF: Record<SideName, number> = {
    AO: -FLG_OFFSET, AI: +FLG_OFFSET, BI: -FLG_OFFSET, BO: +FLG_OFFSET,
};

export const TOTAL_POSITIONS = COLS * ROWS.length * SIDES.length; // 2200

// Shared geometry instances — created once at module load, never disposed (viewer is persistent).
// ponytail: shared across all InstancedMesh instances to avoid N identical GPU uploads (one per batch before).
const BOBBIN_GEO   = new THREE.CylinderGeometry(BOB_R,        BOB_R,        BOB_H,        12);
const FLANGE_GEO   = new THREE.CylinderGeometry(FLG_R,        FLG_R,        FLG_H,        12);
const PEG_GEO      = new THREE.CylinderGeometry(PEG_R,        PEG_R,        PEG_H,         6);
const FIN_RING_GEO = new THREE.TorusGeometry(BOB_R + 0.06, 0.07, 8, 16);
const OVERLAP_GEO  = new THREE.TorusGeometry(BOB_R + 0.14, 0.04, 8, 16);
const SELECTED_GEO = new THREE.CylinderGeometry(BOB_R * 1.04, BOB_R * 1.04, BOB_H * 1.06, 12);
const FOCUS_GEO    = new THREE.TorusGeometry(BOB_R + 0.22, 0.09, 8, 24);

// Rack frame geometry — 38 individual meshes collapsed into 3 InstancedMeshes (posts/rails/beams).
const RACK_H       = ROW_Y['A'] + ROW_PITCH;
const RACK_HC      = RACK_H / 2 - ROW_PITCH * 0.5;
const RAIL_W       = COLS * COL_PITCH + COL_PITCH;
const BEAM_Y       = RACK_HC + RACK_H / 2 + 0.2;
// A post every 10 columns from column 1, plus one at the last column.
const rackPostCols = (cols: number) => [...Array.from({ length: Math.ceil((cols - 1) / 10) }, (_, i) => 1 + i * 10), cols];
const RACK_RAIL_YS = [
    ROW_Y['A'] + ROW_PITCH * 0.55,
    (ROW_Y['A'] + ROW_Y['B']) / 2,
    (ROW_Y['B'] + ROW_Y['C']) / 2,
    (ROW_Y['C'] + ROW_Y['D']) / 2,
    (ROW_Y['D'] + ROW_Y['E']) / 2,
    -ROW_PITCH * 0.55,
];
const RACK_ZS          = [RACK_A_Z, RACK_B_Z];
const RACK_POST_GEO    = new THREE.BoxGeometry(0.12, RACK_H + 0.3, 0.12);
const RACK_RAIL_GEO    = new THREE.BoxGeometry(RAIL_W, 0.09, 0.09);
const RACK_BEAM_GEO    = new THREE.BoxGeometry(RAIL_W, 0.18, 0.18);
const RACK_POST_COUNT  = rackPostCols(COLS).length * RACK_ZS.length;  // capacity at the longest creel
const RACK_RAIL_COUNT  = RACK_RAIL_YS.length * RACK_ZS.length;  // 12
const RACK_BEAM_COUNT  = RACK_ZS.length;                         // 2

// Instance matrices for the rack frame. Rails and beams are scaled along x to the creel length.
const _rackDummy = new THREE.Object3D();
const at = (x: number, y: number, z: number, sx = 1) => {
    _rackDummy.position.set(x, y, z);
    _rackDummy.scale.set(sx, 1, 1);
    _rackDummy.updateMatrix();
    return _rackDummy.matrix.clone();
};
function rackMatrices(cols: number) {
    const cx = camX(cols), sx = (cols + 1) / (COLS + 1);
    return {
        posts: RACK_ZS.flatMap(z => rackPostCols(cols).map(c => at(colX(c), RACK_HC, z))),
        rails: RACK_ZS.flatMap(z => RACK_RAIL_YS.map(y => at(cx, y, z, sx))),
        beams: RACK_ZS.map(z => at(cx, BEAM_Y, z, sx)),
    };
}

// Reusable scratch objects — avoids per-event/per-effect heap allocation.
const _dummy = new THREE.Object3D();
const _mat   = new THREE.Matrix4();
const _vec   = new THREE.Vector3();

// ── palette ───────────────────────────────────────────────────────────────────

export const PALETTE_HEX = [
    '#e11d48','#2563eb','#16a34a','#d97706','#7c3aed',
    '#db2777','#0891b2','#ca8a04','#ea580c','#059669',
    '#9333ea','#dc2626','#0284c7','#65a30d','#c2410c',
    '#1d4ed8','#15803d','#b91c1c','#0369a1','#a16207',
    '#6d28d9','#be185d','#0f766e','#92400e','#166534',
    '#9d174d','#1e40af','#7e22ce','#b45309','#0c4a6e',
];
const EMPTY_HEX          = '#e2e8f0';  // near-white yarn for unloaded positions
const FLANGE_COLOR       = '#c05621';  // orange-brown — matches real bobbin flanges
const PEG_COLOR          = '#374151';  // dark metal grey
const FINISHED_RING_HEX  = '#f59e0b';  // amber — finish-earlier indicator ring
const OVERLAP_RING_HEX   = '#ffffff';  // white glow — position claimed by multiple batches
const SELECT_GLOW_HEX    = '#facc15';  // bright yellow — multi-select highlight
const FOCUS_RING_HEX     = '#06b6d4';  // cyan — the projection's selected point

// ── geometry instances helpers ─────────────────────────────────────────────────

/** Every position on the longest creel, built once; scenes filter it to their column count. */
const ALL_POSITIONS: Array<{ side: SideName; col: number; row: RowName }> = [];
for (const side of SIDES) {
    for (let col = 1; col <= COLS; col++) {
        for (const row of ROWS) {
            ALL_POSITIONS.push({ side, col, row });
        }
    }
}

function placeBobbinMatrix(out: THREE.Object3D, col: number, row: RowName, side: SideName, zOffset = 0) {
    out.position.set(colX(col), ROW_Y[row], SIDE_Z[side] + zOffset);
    out.rotation.set(Math.PI / 2, 0, 0); // align cylinder axis with Z
    out.updateMatrix();
}

// ── AllBobbinFixtures — pegs + flanges for every position ─────────────────────
// These are the same for every position (colour doesn't change), so one draw call each.

type Slot = { side: SideName; col: number; row: RowName };

function AllBobbinFixtures({ slots, visibleSides }: { slots: Slot[]; visibleSides: SideName[] }) {
    const pegRef = useRef<THREE.InstancedMesh>(null!);
    const flgRef = useRef<THREE.InstancedMesh>(null!);

    const positions = useMemo(
        () => slots.filter(({ side }) => visibleSides.includes(side)),
        [slots, visibleSides],
    );

    useLayoutEffect(() => {
        if (!pegRef.current || !flgRef.current) return;
        pegRef.current.count = positions.length;
        flgRef.current.count = positions.length;
        const dummy = _dummy;
        positions.forEach(({ side, col, row }, i) => {
            placeBobbinMatrix(dummy, col, row, side);
            pegRef.current.setMatrixAt(i, dummy.matrix);
            placeBobbinMatrix(dummy, col, row, side, BASE_FLG_ZOFF[side]);
            flgRef.current.setMatrixAt(i, dummy.matrix);
        });
        pegRef.current.instanceMatrix.needsUpdate = true;
        flgRef.current.instanceMatrix.needsUpdate = true;
    }, [positions]);

    return (
        <>
            <instancedMesh ref={pegRef} args={[PEG_GEO, undefined, TOTAL_POSITIONS]} frustumCulled={false}>
                <meshStandardMaterial color={PEG_COLOR} metalness={0.8} roughness={0.3} />
            </instancedMesh>
            <instancedMesh ref={flgRef} args={[FLANGE_GEO, undefined, TOTAL_POSITIONS]} frustumCulled={false}>
                <meshStandardMaterial color={FLANGE_COLOR} metalness={0.2} roughness={0.5} />
            </instancedMesh>
        </>
    );
}

// ── EmptyBobbins ──────────────────────────────────────────────────────────────

function EmptyBobbins({ slots, occupiedKeys, visibleSides, onAssignHover, onEmptyHover }: {
    slots: Slot[];
    occupiedKeys: Set<string>;
    visibleSides: SideName[];
    onAssignHover?: (info: ClickInfo | null) => void;
    onEmptyHover?: (info: ClickInfo | null) => void;
}) {
    const meshRef = useRef<THREE.InstancedMesh>(null!);
    const { camera, gl } = useThree();

    const empties = useMemo(
        () => slots.filter(
            ({ side, col, row }) =>
                visibleSides.includes(side) &&
                !occupiedKeys.has(`${side}:${col}:${row}`)
        ),
        [slots, occupiedKeys, visibleSides],
    );

    useLayoutEffect(() => {
        if (!meshRef.current) return;
        meshRef.current.count = empties.length;
        const dummy = _dummy;
        empties.forEach(({ side, col, row }, i) => {
            placeBobbinMatrix(dummy, col, row, side);
            meshRef.current.setMatrixAt(i, dummy.matrix);
        });
        meshRef.current.instanceMatrix.needsUpdate = true;
    }, [empties]);

    const rectRef = useRef<DOMRect | null>(null);
    useLayoutEffect(() => {
        const el = gl.domElement;
        const reset = () => { rectRef.current = null; };
        el.addEventListener('pointerenter', reset);
        window.addEventListener('resize', reset);
        return () => { el.removeEventListener('pointerenter', reset); window.removeEventListener('resize', reset); };
    }, [gl.domElement]);

    const handlePointerMove = useCallback(
        (e: { stopPropagation?: () => void; instanceId?: number }) => {
            e.stopPropagation?.();
            if (!onAssignHover && !onEmptyHover) return;
            const id = e.instanceId;
            if (id === undefined || id >= empties.length) {
                onAssignHover?.(null);
                onEmptyHover?.(null);
                return;
            }
            const { side, col, row } = empties[id];
            meshRef.current.getMatrixAt(id, _mat);
            _vec.setFromMatrixPosition(_mat).project(camera);
            if (!rectRef.current) rectRef.current = gl.domElement.getBoundingClientRect();
            const rect = rectRef.current;
            const info: ClickInfo = {
                pos: { side, column: col, row },
                currentBatch: null,
                screenX: ((_vec.x + 1) / 2) * rect.width  + rect.left,
                screenY: ((-_vec.y + 1) / 2) * rect.height + rect.top,
            };
            onAssignHover?.(info);
            onEmptyHover?.(info);
        },
        [onAssignHover, onEmptyHover, empties, camera, gl.domElement],
    );

    const handlePointerLeave = useCallback(() => {
        onAssignHover?.(null);
        onEmptyHover?.(null);
    }, [onAssignHover, onEmptyHover]);

    return (
        <instancedMesh
            ref={meshRef}
            args={[BOBBIN_GEO, undefined, TOTAL_POSITIONS]}
            frustumCulled={false}
            onPointerMove={(onAssignHover || onEmptyHover) ? handlePointerMove : undefined}
            onPointerLeave={(onAssignHover || onEmptyHover) ? handlePointerLeave : undefined}
        >
            <meshStandardMaterial color={EMPTY_HEX} roughness={0.8} metalness={0.0} />
        </instancedMesh>
    );
}

// ── FinishedEarlierRings — amber torus rings on finished-earlier positions ────
// Rendered AFTER the batch bobbins so they appear on top.

function FinishedEarlierRings({ finishedPositions }: { finishedPositions: FinishedPosition[] }) {
    const meshRef = useRef<THREE.InstancedMesh>(null!);

    // TorusGeometry: ring radius = BOB_R + 0.06 (just outside bobbin body),
    // tube radius = 0.07, giving a clearly visible amber band around each bobbin.

    const validPositions = useMemo(
        () => finishedPositions.filter(
            (p) => SIDES.includes(p.side as SideName) && ROWS.includes(p.row as RowName),
        ),
        [finishedPositions],
    );

    useLayoutEffect(() => {
        if (!meshRef.current || validPositions.length === 0) return;
        const dummy = _dummy;
        validPositions.forEach((p, i) => {
            // TorusGeometry lies in the XY plane by default; we need it in the XZ plane
            // (around the bobbin cylinder axis), so rotate 90° around X just like the bobbin.
            dummy.position.set(colX(p.column), ROW_Y[p.row as RowName], SIDE_Z[p.side as SideName]);
            dummy.rotation.set(Math.PI / 2, 0, 0);
            dummy.updateMatrix();
            meshRef.current.setMatrixAt(i, dummy.matrix);
        });
        meshRef.current.instanceMatrix.needsUpdate = true;
    }, [validPositions]);

    if (validPositions.length === 0) return null;

    return (
        <instancedMesh ref={meshRef} args={[FIN_RING_GEO, undefined, validPositions.length]} frustumCulled={false}>
            <meshStandardMaterial color={FINISHED_RING_HEX} emissive={FINISHED_RING_HEX} emissiveIntensity={0.4} roughness={0.3} metalness={0.1} />
        </instancedMesh>
    );
}

// ── OverlapMarkers — white glow ring on positions claimed by >1 batch ─────────

function OverlapMarkers({ overlapKeys }: { overlapKeys: Set<string> }) {
    const meshRef = useRef<THREE.InstancedMesh>(null!);
    // Slightly larger ring than FinishedEarlierRings, thinner tube — sits outside both

    const positions = useMemo(
        () => ALL_POSITIONS.filter(({ side, col, row }) => overlapKeys.has(`${side}:${col}:${row}`)),
        [overlapKeys],
    );

    useLayoutEffect(() => {
        if (!meshRef.current || positions.length === 0) return;
        const dummy = _dummy;
        positions.forEach((p, i) => {
            dummy.position.set(colX(p.col), ROW_Y[p.row], SIDE_Z[p.side]);
            dummy.rotation.set(Math.PI / 2, 0, 0);
            dummy.updateMatrix();
            meshRef.current.setMatrixAt(i, dummy.matrix);
        });
        meshRef.current.instanceMatrix.needsUpdate = true;
    }, [positions]);

    if (positions.length === 0) return null;

    return (
        <instancedMesh ref={meshRef} args={[OVERLAP_GEO, undefined, positions.length]} frustumCulled={false}>
            <meshStandardMaterial
                color={OVERLAP_RING_HEX}
                emissive={OVERLAP_RING_HEX}
                emissiveIntensity={0.7}
                roughness={0.2}
                metalness={0.1}
            />
        </instancedMesh>
    );
}

// ── SelectedBobbins — bright yellow glow on manually selected positions ───────

function SelectedBobbins({ slots, selectedPositions, visibleSides }: {
    slots: Slot[];
    selectedPositions: Set<string>;
    visibleSides: SideName[];
}) {
    const meshRef = useRef<THREE.InstancedMesh>(null!);

    const positions = useMemo(
        () => slots.filter(
            ({ side, col, row }) =>
                visibleSides.includes(side) &&
                selectedPositions.has(`${side}:${col}:${row}`)
        ),
        [slots, selectedPositions, visibleSides],
    );

    useLayoutEffect(() => {
        if (!meshRef.current) return;
        meshRef.current.count = positions.length;
        if (positions.length === 0) return;
        const dummy = _dummy;
        positions.forEach(({ side, col, row }, i) => {
            placeBobbinMatrix(dummy, col, row, side);
            meshRef.current.setMatrixAt(i, dummy.matrix);
        });
        meshRef.current.instanceMatrix.needsUpdate = true;
    }, [positions]);

    if (selectedPositions.size === 0) return null;

    return (
        <instancedMesh ref={meshRef} args={[SELECTED_GEO, undefined, TOTAL_POSITIONS]} frustumCulled={false}>
            <meshStandardMaterial
                color={SELECT_GLOW_HEX}
                emissive={SELECT_GLOW_HEX}
                emissiveIntensity={1.5}
                roughness={0.2}
                metalness={0.0}
                transparent
                opacity={0.85}
            />
        </instancedMesh>
    );
}

// ── BatchBobbins — one instanced mesh per batch, own colour ──────────────────

interface BatchBobbinsProps {
    batch:            BatchItem;
    displayPositions: BatchPosition[];
    colorHex:         string;
    finishedKeys:     Set<string>;
    isSelected:       boolean;
    hasSelection:     boolean;
    visibleSides:     SideName[];
    onHover:          (info: HoverInfo | null) => void;
    onAssignHover?:   (info: ClickInfo | null) => void;
    camera:           THREE.Camera;
    domElement:       HTMLCanvasElement;
}

function BatchBobbins({ batch, displayPositions, colorHex, finishedKeys, isSelected, hasSelection, visibleSides, onHover, onAssignHover, camera, domElement }: BatchBobbinsProps) {
    const meshRef  = useRef<THREE.InstancedMesh>(null!);
    const rectRef  = useRef<DOMRect | null>(null);
    useLayoutEffect(() => {
        const reset = () => { rectRef.current = null; };
        domElement.addEventListener('pointerenter', reset);
        window.addEventListener('resize', reset);
        return () => { domElement.removeEventListener('pointerenter', reset); window.removeEventListener('resize', reset); };
    }, [domElement]);

    const rawPositions = isSelected ? batch.positions : displayPositions;
    const positions    = rawPositions.filter(p => visibleSides.includes(p.side));
    const count        = positions.length;
    const maxCount     = rawPositions.length; // capacity = unfiltered (may be > visible count)

    const matColor       = hasSelection && !isSelected ? '#1e293b' : colorHex;
    const emissiveColor  = isSelected ? colorHex : '#000000';
    const emissiveIntens = isSelected ? 0.4 : 0;

    useLayoutEffect(() => {
        if (!meshRef.current) return;
        meshRef.current.count = count; // visible instance count (may be < maxCount)
        if (count === 0) { meshRef.current.instanceMatrix.needsUpdate = true; return; }
        const dummy = _dummy;
        positions.forEach((pos, i) => {
            placeBobbinMatrix(dummy, pos.column, pos.row, pos.side);
            meshRef.current.setMatrixAt(i, dummy.matrix);
        });
        meshRef.current.instanceMatrix.needsUpdate = true;
    }, [positions, count]);

    const handlePointerMove = useCallback(
        (e: { stopPropagation?: () => void; instanceId?: number }) => {
            e.stopPropagation?.();
            const id = e.instanceId;
            if (id === undefined || id >= count) return;
            const pos = positions[id];
            meshRef.current.getMatrixAt(id, _mat);
            _vec.setFromMatrixPosition(_mat).project(camera);
            if (!rectRef.current) rectRef.current = domElement.getBoundingClientRect();
            const rect = rectRef.current;
            const sx = ((_vec.x + 1) / 2) * rect.width  + rect.left;
            const sy = ((-_vec.y + 1) / 2) * rect.height + rect.top;
            const key = `${pos.side}:${pos.column}:${pos.row}`;
            onHover({
                batch: batch.batch, net_weight: batch.net_weight,
                material: batch.material, creel_side: batch.creel_side,
                creel_from: batch.creel_from, creel_to: batch.creel_to,
                count: batch.count, custom: batch.custom ?? {},
                posIdx: id + 1, totalPos: count,
                posSide: pos.side, posCol: pos.column, posRow: pos.row,
                isFinishedEarlier: finishedKeys.has(key),
                colorHex, loaded: batch.positions.length,
                screenX: sx, screenY: sy,
            });
            onAssignHover?.({ pos: { side: pos.side, column: pos.column, row: pos.row }, currentBatch: batch.batch, screenX: sx, screenY: sy });
        },
        [batch, positions, count, camera, domElement, onHover, onAssignHover, finishedKeys, colorHex],
    );

    if (maxCount === 0) return null;

    return (
        <instancedMesh
            ref={meshRef}
            args={[BOBBIN_GEO, undefined, Math.max(1, maxCount)]}
            frustumCulled={false}
            onPointerMove={handlePointerMove}
            onPointerLeave={() => { onHover(null); onAssignHover?.(null); }}
        >
            <meshStandardMaterial
                color={matColor}
                emissive={emissiveColor}
                emissiveIntensity={emissiveIntens}
                roughness={0.65}
                metalness={0.05}
                polygonOffset={isSelected}
                polygonOffsetFactor={isSelected ? -1 : 0}
                polygonOffsetUnits={isSelected ? -1 : 0}
            />
        </instancedMesh>
    );
}

// ── RackFrames — both racks as 3 InstancedMeshes (was 36 individual meshes) ───

function RackFrames({ cols }: { cols: number }) {
    const postRef = useRef<THREE.InstancedMesh>(null!);
    const railRef = useRef<THREE.InstancedMesh>(null!);
    const beamRef = useRef<THREE.InstancedMesh>(null!);

    useLayoutEffect(() => {
        const m = rackMatrices(cols);
        postRef.current.count = m.posts.length;
        m.posts.forEach((x, i) => postRef.current.setMatrixAt(i, x));
        m.rails.forEach((x, i) => railRef.current.setMatrixAt(i, x));
        m.beams.forEach((x, i) => beamRef.current.setMatrixAt(i, x));
        postRef.current.instanceMatrix.needsUpdate = true;
        railRef.current.instanceMatrix.needsUpdate = true;
        beamRef.current.instanceMatrix.needsUpdate = true;
    }, [cols]);

    return (
        <>
            <instancedMesh ref={postRef} args={[RACK_POST_GEO, undefined, RACK_POST_COUNT]} frustumCulled={false}>
                <meshStandardMaterial color="#2d5a27" metalness={0.4} roughness={0.6} />
            </instancedMesh>
            <instancedMesh ref={railRef} args={[RACK_RAIL_GEO, undefined, RACK_RAIL_COUNT]} frustumCulled={false}>
                <meshStandardMaterial color="#3a7a33" metalness={0.3} roughness={0.7} />
            </instancedMesh>
            <instancedMesh ref={beamRef} args={[RACK_BEAM_GEO, undefined, RACK_BEAM_COUNT]} frustumCulled={false}>
                <meshStandardMaterial color="#2d5a27" metalness={0.4} roughness={0.5} />
            </instancedMesh>
        </>
    );
}

// ── FocusMarker — cyan ring on the cord projection's selected point ───────────

function FocusMarker({ pos }: { pos: BatchPosition }) {
    return (
        <mesh position={[colX(pos.column), ROW_Y[pos.row], SIDE_Z[pos.side]]} rotation={[Math.PI / 2, 0, 0]} geometry={FOCUS_GEO}>
            <meshStandardMaterial color={FOCUS_RING_HEX} emissive={FOCUS_RING_HEX} emissiveIntensity={1.2} roughness={0.2} />
        </mesh>
    );
}

// ── Labels ────────────────────────────────────────────────────────────────────

function useSceneLabelColors() {
    // Default = light text for dark 3D backgrounds.
    // If the app is in light mode (high-lightness --background), switch to dark text.
    const [c, setC] = useState({ main: '#e2e8f0', sub: '#94a3b8', dim: '#64748b' });
    useEffect(() => {
        const bg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
        const lightness = parseFloat(bg.split(' ')[2] ?? '10');
        if (lightness >= 50) {
            setC({ main: '#0f172a', sub: '#334155', dim: '#64748b' });
        }
    }, []);
    return c;
}

function SceneLabels({ cols }: { cols: number }) {
    const labelY  = ROW_Y['A'] + ROW_PITCH * 1.2;
    const cx      = camX(cols);
    const lc      = useSceneLabelColors();

    return (
        <>
            {/* Rack labels — XY plane, face +Z toward camera */}
            <Text position={[cx, labelY + 0.8, RACK_A_Z]} fontSize={1.4} color={lc.main} anchorX="center" anchorY="bottom" fontWeight="bold">Rack A</Text>
            <Text position={[cx, labelY + 0.8, RACK_B_Z]} fontSize={1.4} color={lc.main} anchorX="center" anchorY="bottom" fontWeight="bold">Rack B</Text>

            {/* Side labels — XY plane, face +Z toward camera */}
            {([['AO', SIDE_Z.AO], ['AI', SIDE_Z.AI], ['BI', SIDE_Z.BI], ['BO', SIDE_Z.BO]] as [string, number][]).map(
                ([lbl, z]) => (
                    <Text key={lbl} position={[cx, labelY, z]} fontSize={0.85} color={lc.sub} anchorX="center" anchorY="bottom">
                        {lbl}
                    </Text>
                ),
            )}

            {/* Column markers — every 25 columns */}
            {[...[25, 50, 75, 100].filter((c) => c < cols - 5), cols].map((c) => (
                <Text key={c} position={[colX(c), labelY, SIDE_Z['AI']]} fontSize={0.5} color={lc.dim} anchorX="center" anchorY="bottom">
                    {c}
                </Text>
            ))}

            {/* Row letters — at x+ end */}
            {ROWS.map((row) => (
                <Text key={row} position={[colX(1) + 0.4, ROW_Y[row], SIDE_Z['AI'] + 0.5]} fontSize={0.55} color={lc.main} anchorX="left" anchorY="middle">
                    {row}
                </Text>
            ))}

            {/* Aisle label */}
            <Text position={[cx, -ROW_PITCH * 0.8, 0]} fontSize={0.6} color={lc.dim} anchorX="center" anchorY="top">
                ← AISLE →
            </Text>
        </>
    );
}

// ── SceneInvalidator — schedules a Three.js frame after every React re-render ─
// Required for frameloop="demand": React re-renders (prop changes) don't automatically
// trigger a new WebGL frame; this bridge closes that gap.
function SceneInvalidator() {
    const { invalidate } = useThree();
    // ponytail: useLayoutEffect (not useEffect) so invalidate() is called synchronously before
    // the browser yields — the RAF it schedules can only fire after all sibling useLayoutEffects
    // (matrix setters) complete, guaranteeing the first frame sees correct geometry.
    useLayoutEffect(() => { invalidate(); });
    return null;
}

// ── Scene ─────────────────────────────────────────────────────────────────────

function CreelScene({ cols, focus, batches, finishedPositions, onHover, camera, domElement, highlighted, colors, visibleSides, selectedPositions, onAssignHover, onEmptyHover, controlsRef, onUserMove }: {
    cols: number; focus: BatchPosition | null;
    batches: BatchItem[]; finishedPositions: FinishedPosition[];
    onHover: (info: HoverInfo | null) => void;
    camera: THREE.Camera; domElement: HTMLCanvasElement;
    highlighted: Set<string> | null;
    colors: Map<string, string>;
    visibleSides: SideName[];
    selectedPositions: Set<string>;
    onAssignHover?: (info: ClickInfo | null) => void;
    onEmptyHover?: (info: ClickInfo | null) => void;
    controlsRef: RefObject<Controls | null>;
    onUserMove: () => void;
}) {
    // First batch to claim a position wins; later (older carry-over) batches only
    // fill positions not already taken — prevents z-fighting on overlapping data.
    const dedupedBatches = useMemo(() => {
        const claimed = new Set<string>();
        return batches.map((b) => ({
            ...b,
            positions: b.positions.filter((p) => {
                const key = `${p.side}:${p.column}:${p.row}`;
                if (claimed.has(key)) return false;
                claimed.add(key);
                return true;
            }),
        }));
    }, [batches]);

    const occupiedKeys = useMemo(() => {
        const s = new Set<string>();
        batches.forEach((b) => b.positions.forEach((p) => s.add(`${p.side}:${p.column}:${p.row}`)));
        return s;
    }, [batches]);

    const finishedKeys = useMemo(() => {
        const s = new Set<string>();
        finishedPositions.forEach((p) => s.add(`${p.side}:${p.column}:${p.row}`));
        return s;
    }, [finishedPositions]);

    const overlapKeys = useMemo(() => {
        const counts = new Map<string, number>();
        batches.forEach((b) =>
            b.positions.forEach((p) => {
                const key = `${p.side}:${p.column}:${p.row}`;
                counts.set(key, (counts.get(key) ?? 0) + 1);
            }),
        );
        const s = new Set<string>();
        counts.forEach((n, key) => { if (n > 1) s.add(key); });
        return s;
    }, [batches]);

    const { invalidate } = useThree();
    const slots = useMemo(() => ALL_POSITIONS.filter((p) => p.col <= cols), [cols]);
    const cx = camX(cols);

    return (
        <>
            <SceneInvalidator />
            <ambientLight intensity={0.65} />
            <directionalLight position={[cx, 30, 0]}  intensity={1.0} />
            <directionalLight position={[cx, 10, 40]} intensity={0.6} />

            <OrbitControls
                ref={controlsRef}
                makeDefault
                target={[cx, CAM_Y, 0]}
                onStart={onUserMove}
                enableDamping
                dampingFactor={0.07}
                minDistance={0.5}
                maxDistance={300}
                onChange={() => invalidate()}
            />

            <RackFrames cols={cols} />

            {/* Pegs + flanges (filtered by visibleSides) */}
            <AllBobbinFixtures slots={slots} visibleSides={visibleSides} />

            {/* Bobbin bodies — empty positions */}
            <EmptyBobbins slots={slots} occupiedKeys={occupiedKeys} visibleSides={visibleSides} onAssignHover={onAssignHover} onEmptyHover={onEmptyHover} />

            {/* Bobbin bodies — one coloured mesh per batch.
                Normal display: deduped positions (first batch wins each position).
                Selected display: full stored positions so the entire batch extent
                is visible, even where it overlaps higher-priority batches.
                Key includes position count so InstancedMesh capacity grows on assign. */}
            {dedupedBatches.map((b, i) => (
                <BatchBobbins
                    key={`${b.batch}-${batches[i].positions.length}`}
                    batch={batches[i]}
                    displayPositions={b.positions}
                    colorHex={colors.get(b.batch) ?? PALETTE_HEX[i % PALETTE_HEX.length]}
                    finishedKeys={finishedKeys}
                    isSelected={highlighted?.has(b.batch) ?? false}
                    hasSelection={highlighted !== null}
                    visibleSides={visibleSides}
                    onHover={onHover}
                    onAssignHover={onAssignHover}
                    camera={camera}
                    domElement={domElement}
                />
            ))}

            {/* White rings on positions claimed by more than one batch */}
            <OverlapMarkers overlapKeys={overlapKeys} />

            {/* Yellow glow on user-selected bobbins (for assignment) */}
            <SelectedBobbins slots={slots} selectedPositions={selectedPositions} visibleSides={visibleSides} />

            {/* Amber rings on finished-earlier positions — rendered last so always visible */}
            <FinishedEarlierRings finishedPositions={finishedPositions} />

            {focus && <FocusMarker pos={focus} />}

            <SceneLabels cols={cols} />

            {/* View cube — click any face to jump to that orthographic view. Sits under the camera buttons. */}
            <GizmoHelper alignment="top-right" margin={[72, 130]}>
                <GizmoViewcube
                    color="#1e293b"
                    strokeColor="#475569"
                    textColor="#f1f5f9"
                    hoverColor="#3b82f6"
                    opacity={0.9}
                    faces={['+X', '-X', '+Y', '-Y', '+Z', '-Z']}
                />
            </GizmoHelper>

            {/* Cartesian axis indicator */}
            <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
                <GizmoViewport
                    axisColors={['#ef4444', '#22c55e', '#3b82f6']}
                    labelColor="white"
                    labels={['+X', '+Y', '+Z']}
                />
            </GizmoHelper>
        </>
    );
}

// ── Overlays ──────────────────────────────────────────────────────────────────

const overlayCard = 'rounded-lg border border-border bg-background/95 shadow-md backdrop-blur-sm';

function CameraControls({ view, onView, onZoom, onReset }: {
    view: CameraView | null;
    onView: (v: CameraView) => void;
    onZoom: (factor: number) => void;
    onReset: () => void;
}) {
    const iconBtn = 'flex size-7 items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent';
    return (
        <div className={`absolute right-3 top-3 z-10 flex items-center gap-0.5 p-1 ${overlayCard}`} onPointerDown={(e) => e.stopPropagation()}>
            <div className="flex gap-0.5 rounded-md bg-muted p-0.5" role="group" aria-label="Camera view">
                {(['front', 'top', 'iso'] as const).map((v) => (
                    <button
                        key={v}
                        type="button"
                        onClick={() => onView(v)}
                        aria-pressed={view === v}
                        className={`h-6 rounded px-2.5 text-xs font-medium capitalize transition-colors ${
                            view === v ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        {v}
                    </button>
                ))}
            </div>
            <button type="button" className={iconBtn} onClick={() => onZoom(1.25)} aria-label="Zoom out" title="Zoom out"><Minus className="size-3.5" /></button>
            <button type="button" className={iconBtn} onClick={() => onZoom(0.8)} aria-label="Zoom in" title="Zoom in"><Plus className="size-3.5" /></button>
            <button type="button" className={iconBtn} onClick={onReset} aria-label="Reset view" title="Reset view"><RotateCcw className="size-3.5" /></button>
        </div>
    );
}

function Key({ selecting }: { selecting: boolean }) {
    const dot = 'size-2.5 shrink-0 rounded-full';
    return (
        <div className={`absolute bottom-3 left-3 z-10 flex items-center gap-4 px-3 py-2 text-xs text-muted-foreground ${overlayCard}`} onPointerDown={(e) => e.stopPropagation()}>
            <span className="flex items-center gap-1.5"><span className={`${dot} border border-slate-400`} style={{ backgroundColor: EMPTY_HEX }} />Unloaded</span>
            <span className="flex items-center gap-1.5"><span className={`${dot} border-2`} style={{ borderColor: FINISHED_RING_HEX }} />Finished early</span>
            <span className="flex items-center gap-1.5"><span className={`${dot} border-2 border-white bg-slate-500`} />Overlap</span>
            {selecting && (
                <span className="flex items-center gap-1.5"><span className={dot} style={{ backgroundColor: SELECT_GLOW_HEX, boxShadow: `0 0 6px ${SELECT_GLOW_HEX}` }} />Selected</span>
            )}
        </div>
    );
}

// ── Tooltip ───────────────────────────────────────────────────────────────────

function Tooltip({ info, cord }: { info: HoverInfo; cord: string | null }) {
    const fields: [string, string][] = [
        ['Range', `${info.creel_side} ${info.creel_from} → ${info.creel_to}  (#${info.posIdx} of ${info.totalPos})`],
        ['Material', info.material ?? '—'],
        ['Net weight', `${info.net_weight.toFixed(1)} kg`],
        ...(cord ? [['Cord', cord] as [string, string]] : []),
        ...Object.entries(info.custom).filter(([, v]) => v),
    ];
    return (
        <div
            className="pointer-events-none fixed z-50 w-64 rounded-lg border border-border bg-popover/95 p-3 text-xs shadow-lg backdrop-blur-sm"
            style={{ left: info.screenX + 14, top: info.screenY - 10 }}
        >
            <div className="mb-2 flex items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: info.colorHex }} />
                <span className="font-mono text-[13px] font-semibold text-popover-foreground">{info.batch}</span>
                <span className="ml-auto font-mono text-[11px] text-muted-foreground">{info.posSide} {info.posCol}{info.posRow}</span>
            </div>
            <dl className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-1">
                {fields.map(([k, v]) => (
                    <div key={k} className="contents">
                        <dt className="truncate text-muted-foreground">{k}</dt>
                        <dd className="font-medium text-popover-foreground">{v}</dd>
                    </div>
                ))}
            </dl>
            {info.isFinishedEarlier && (
                <p className="mt-2 rounded bg-amber-500/15 px-2 py-1 font-semibold text-amber-600 dark:text-amber-400">Finished early</p>
            )}
            {info.loaded > info.count && (
                <p className="mt-2 flex items-center gap-1.5 rounded bg-orange-500/10 px-2 py-1 font-medium text-orange-700 dark:text-orange-400">
                    <TriangleAlert className="size-3" />Over quota: {info.loaded} of {info.count} loaded
                </p>
            )}
        </div>
    );
}

function EmptyTooltip({ info, cord }: { info: ClickInfo; cord: string | null }) {
    return (
        <div
            className="pointer-events-none fixed z-50 rounded-lg border border-border bg-popover/95 px-2.5 py-2 text-xs shadow-lg backdrop-blur-sm"
            style={{ left: info.screenX + 14, top: info.screenY - 10 }}
        >
            <p className="font-mono font-semibold text-popover-foreground">
                {info.pos.side}&nbsp;·&nbsp;Col&nbsp;{info.pos.column}&nbsp;·&nbsp;Row&nbsp;{info.pos.row}
            </p>
            <p className="mt-0.5 text-muted-foreground">Unloaded{cord ? ` · cord ${cord}` : ''}</p>
        </div>
    );
}

// ── Root ──────────────────────────────────────────────────────────────────────

// memo prevents tooltip-state re-renders (setHovered / setEmptyHover) from cascading
// into the R3F Canvas and triggering scene reconciliation during a click.
const SceneWrapper = memo(function SceneWrapper({ cols, focus, batches, finishedPositions, onHover, highlighted, colors, visibleSides, selectedPositions, onReady, onAssignHover, onEmptyHover, controlsRef, onUserMove }: {
    cols: number; focus: BatchPosition | null;
    batches: BatchItem[]; finishedPositions: FinishedPosition[];
    onHover: (info: HoverInfo | null) => void;
    highlighted: Set<string> | null;
    colors: Map<string, string>;
    visibleSides: SideName[];
    selectedPositions: Set<string>;
    onReady?: () => void;
    onAssignHover?: (info: ClickInfo | null) => void;
    onEmptyHover?: (info: ClickInfo | null) => void;
    controlsRef: RefObject<Controls | null>;
    onUserMove: () => void;
}) {
    const cameraRef    = useRef<THREE.Camera | null>(null);
    const domElemRef   = useRef<HTMLCanvasElement | null>(null);
    const [ready, setReady] = useState(false);

    return (
        <Canvas
            frameloop="demand"
            camera={{ position: cameraPos('default', camX(cols)), fov: 52, near: 0.01, far: 2000 }}
            gl={{ antialias: false, alpha: true, powerPreference: 'high-performance' }}
            style={{ background: '#475569' }}
            onCreated={({ camera, gl }) => {
                cameraRef.current  = camera;
                domElemRef.current = gl.domElement;
                setReady(true);
                setTimeout(() => onReady?.(), 200);
            }}
        >
            <Suspense fallback={null}>
                {ready && cameraRef.current && domElemRef.current && (
                    <CreelScene
                        cols={cols}
                        focus={focus}
                        batches={batches}
                        finishedPositions={finishedPositions}
                        onHover={onHover}
                        camera={cameraRef.current}
                        domElement={domElemRef.current}
                        highlighted={highlighted}
                        colors={colors}
                        visibleSides={visibleSides}
                        selectedPositions={selectedPositions}
                        onAssignHover={onAssignHover}
                        onEmptyHover={onEmptyHover}
                        controlsRef={controlsRef}
                        onUserMove={onUserMove}
                    />
                )}
            </Suspense>
        </Canvas>
    );
});

// Stable defaults: inline literals would be new objects on every render and
// defeat the memoisation downstream.
const NO_FINISHED_POSITIONS: FinishedPosition[] = [];
const ALL_VISIBLE_SIDES: SideName[] = ['AI', 'AO', 'BI', 'BO'];
const NO_SELECTED_POSITIONS: Set<string> = new Set();

/**
 * The 3D creel. Colours and highlighting come from the page (its batch panel owns grouping);
 * passing onPositionToggle turns on click-to-select.
 */
export function Creel3DViewer({
    batches,
    colors,
    highlighted,
    finishedPositions = NO_FINISHED_POSITIONS,
    visibleSides = ALL_VISIBLE_SIDES,
    selectedPositions = NO_SELECTED_POSITIONS,
    onPositionToggle,
    cols = COLS,
    focusPosition = null,
    cordLabel,
}: {
    batches: BatchItem[];
    colors: Map<string, string>;
    highlighted: Set<string> | null;
    finishedPositions?: FinishedPosition[];
    visibleSides?: SideName[];
    selectedPositions?: Set<string>;
    onPositionToggle?: (pos: BatchPosition) => void;
    /** Columns on this creel type; positions beyond it are not drawn. */
    cols?: number;
    /** Bobbin to ring and pan the camera to (the cord projection's selected point). */
    focusPosition?: BatchPosition | null;
    /** Cord numbers for a position, shown in the hover tooltip. */
    cordLabel?: (pos: BatchPosition) => string | null;
}) {
    // Positions past the last column have no bobbin on this creel type.
    const shownBatches = useMemo(
        () => (cols >= COLS ? batches : batches.map((b) => ({ ...b, positions: b.positions.filter((p) => p.column <= cols) }))),
        [batches, cols],
    );
    const shownFinished = useMemo(
        () => (cols >= COLS ? finishedPositions : finishedPositions.filter((p) => p.column <= cols)),
        [finishedPositions, cols],
    );
    const [hovered, setHovered]             = useState<HoverInfo | null>(null);
    const [emptyHover, setEmptyHover]       = useState<ClickInfo | null>(null);
    const [sceneReady, setSceneReady]       = useState(false);
    const [view, setView]                   = useState<CameraView | null>(null);
    const controlsRef = useRef<Controls | null>(null);

    // assignHoverRef: current bobbin under cursor (null when cursor leaves the mesh).
    // lastHoverRef:   last known valid hover — never cleared on leave, only updated on move.
    //
    // Why two refs? R3F's native canvas event handlers run synchronously BEFORE React's
    // synthetic events bubble. So when the user clicks a bobbin:
    //   1. Native pointerdown on canvas → R3F fires onPointerLeave on the mesh
    //      → assignHoverRef = null
    //   2. React synthetic onPointerDown bubbles to the outer div
    //      → by now assignHoverRef is already null
    //
    // lastHoverRef is only set, never cleared, so it survives step 1.
    // In handleDivPointerUp we fall back to lastHoverRef and verify spatially
    // (click must be within 80px of the bobbin's projected screen center) to
    // avoid toggling a stale bobbin when the user clicks empty canvas far away.
    const assignHoverRef = useRef<ClickInfo | null>(null);
    const lastHoverRef   = useRef<ClickInfo | null>(null);

    const handleSceneReady = useCallback(() => setSceneReady(true), []);
    const handleUserMove   = useCallback(() => setView(null), []);

    // Pure click-tracking — no state mutations so R3F re-renders never break the click path.
    const handleAssignHover = useCallback((info: ClickInfo | null) => {
        assignHoverRef.current = info;
        if (info !== null) lastHoverRef.current = info;
    }, []);

    // Separate path for the empty-bobbin tooltip — state update is intentionally isolated
    // from handleAssignHover so it cannot interfere with click detection.
    const handleEmptyHover = useCallback((info: ClickInfo | null) => {
        setEmptyHover(info);
    }, []);

    // Camera buttons move the camera directly; controls.update() fires 'change', which re-renders the scene.
    const moveCamera = useCallback((v: CameraView) => {
        const c = controlsRef.current;
        if (!c) return;
        c.target.set(camX(cols), CAM_Y, 0);
        c.object.position.set(...cameraPos(v, camX(cols)));
        c.update();
    }, [cols]);
    const handleView  = (v: CameraView) => { moveCamera(v); setView(v); };
    const handleReset = () => { moveCamera('default'); setView(null); };

    // Re-centre when the creel type changes length.
    const firstCols = useRef(cols);
    useEffect(() => {
        if (cols === firstCols.current) return;
        firstCols.current = cols;
        moveCamera('default');
        setView(null);
    }, [cols, moveCamera]);

    // Pan (keeping the viewing angle) so the focused bobbin is the orbit centre.
    useEffect(() => {
        const c = controlsRef.current;
        if (!c || !focusPosition) return;
        const to = new THREE.Vector3(colX(focusPosition.column), ROW_Y[focusPosition.row], SIDE_Z[focusPosition.side]);
        c.object.position.add(to.clone().sub(c.target));
        c.target.copy(to);
        c.update();
        setView(null);
    }, [focusPosition]);
    const handleZoom  = (factor: number) => {
        const c = controlsRef.current;
        if (!c) return;
        c.object.position.sub(c.target).multiplyScalar(factor).add(c.target);
        c.update();
    };

    const pointerDownRef = useRef<{ x: number; y: number; time: number } | null>(null);

    const handleDivPointerDown = useCallback((e: React.PointerEvent) => {
        if (e.button !== 0) return;
        pointerDownRef.current = { x: e.clientX, y: e.clientY, time: Date.now() };
    }, []);

    // Fire toggle only on a short, non-dragging click.
    const handleDivPointerUp = useCallback((e: React.PointerEvent) => {
        if (e.button !== 0 || !pointerDownRef.current) return;
        const dx   = e.clientX - pointerDownRef.current.x;
        const dy   = e.clientY - pointerDownRef.current.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const dt   = Date.now() - pointerDownRef.current.time;
        pointerDownRef.current = null;
        if (dist > 5 || dt > 500) return; // orbit drag / long-press → not a select

        // Primary: current hover (may be null — cleared by R3F's pointerLeave during click).
        // Fallback: last known hover, accepted only if click is spatially close to that bobbin.
        let clickInfo = assignHoverRef.current;
        if (!clickInfo && lastHoverRef.current) {
            const last = lastHoverRef.current;
            const nearDist = Math.sqrt((e.clientX - last.screenX) ** 2 + (e.clientY - last.screenY) ** 2);
            if (nearDist < 80) clickInfo = last;
        }

        if (clickInfo) onPositionToggle?.(clickInfo.pos);
    }, [onPositionToggle]);

    const selecting = !!onPositionToggle;

    return (
        <div
            className="relative h-full w-full"
            onPointerDown={selecting ? handleDivPointerDown : undefined}
            onPointerUp={selecting ? handleDivPointerUp : undefined}
            style={selecting ? { cursor: 'crosshair' } : undefined}
        >
            {/* Loading overlay — shown until Three.js scene fires its first frame */}
            {!sceneReady && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-background">
                    <Loader2 className="mb-3 h-10 w-10 animate-spin text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">Loading creel visualization…</p>
                </div>
            )}

            <SceneWrapper
                cols={cols}
                focus={focusPosition}
                batches={shownBatches}
                finishedPositions={shownFinished}
                onHover={setHovered}
                highlighted={highlighted}
                colors={colors}
                visibleSides={visibleSides}
                selectedPositions={selectedPositions}
                onReady={handleSceneReady}
                onAssignHover={handleAssignHover}
                onEmptyHover={handleEmptyHover}
                controlsRef={controlsRef}
                onUserMove={handleUserMove}
            />
            <CameraControls view={view} onView={handleView} onZoom={handleZoom} onReset={handleReset} />
            <Key selecting={selecting} />
            {hovered && <Tooltip info={hovered} cord={cordLabel?.({ side: hovered.posSide, column: hovered.posCol, row: hovered.posRow }) ?? null} />}
            {!hovered && emptyHover && <EmptyTooltip info={emptyHover} cord={cordLabel?.(emptyHover.pos) ?? null} />}
            <p className="pointer-events-none absolute bottom-5 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap text-xs text-slate-200 [text-shadow:0_1px_2px_rgb(0_0_0/0.5)]">
                {selecting
                    ? `Click a bobbin to add or remove it${selectedPositions.size > 0 ? ` · ${selectedPositions.size} selected` : ''} · Drag to rotate · Esc clears`
                    : 'Drag to rotate · Scroll to zoom · Right-drag to pan'}
            </p>
        </div>
    );
}
