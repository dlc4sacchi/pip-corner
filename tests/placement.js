import { CORNERS, aspectSize, cornerPosition, fitsAutoPiP, nearestCorner, rotateCorner } from '../placement.js';

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const area = { x: -1600, y: 30, width: 1600, height: 900 };
const frame = { width: 320, height: 180 };
const positions = [
    { x: -1580, y: 50 }, { x: -340, y: 50 },
    { x: -340, y: 730 }, { x: -1580, y: 730 },
];
for (const [i, corner] of CORNERS.entries()) {
    equal(cornerPosition(corner, 20, area, frame), positions[i]);
    equal(nearestCorner(area, { ...frame, ...positions[i] }), corner);
    equal(rotateCorner(corner, 1), CORNERS[(i + 1) % 4]);
    equal(rotateCorner(corner, -1), CORNERS[(i + 3) % 4]);
}
equal(cornerPosition('bottom-right', 50, area, { width: 1610, height: 880 }),
    { x: -1600, y: 40 });
equal(fitsAutoPiP(area, { width: 560, height: 315 }, false, 35), true);
equal(fitsAutoPiP(area, { width: 561, height: 315 }, false, 35), false);
equal(fitsAutoPiP(area, { width: 640, height: 360 }, true, 35), true);
equal(fitsAutoPiP(area, { width: 640, height: 361 }, true, 35), false);
equal(fitsAutoPiP(area, { width: 0, height: 0 }, false, 35), false);
equal(fitsAutoPiP(area, { width: 800, height: 450 }, false, 50), true);
equal(fitsAutoPiP(area, { width: 800, height: 451 }, false, 50), false);
equal(fitsAutoPiP(area, { width: 800, height: 451 }, true, 50), true);
// 29 / 100 has an inexact binary representation. Include the exact pixel boundary.
equal(fitsAutoPiP(area, { width: 464, height: 261 }, false, 29), true);
console.log('Placement tests passed');

const min = { width: 1, height: 1 };
const landscape = 16 / 9;
equal(aspectSize({ width: 400, height: 180 }, landscape, 'width', min, area),
    { width: 400, height: 225 });
equal(aspectSize({ width: 320, height: 400 }, 9 / 16, 'height', min, area),
    { width: 225, height: 400 });
equal(aspectSize({ width: 600, height: 100 }, 1, 'corner', min, area),
    { width: 350, height: 350 });
equal(aspectSize({ width: 380, height: 220 }, 4 / 3, null, { width: 360, height: 202 }, area),
    { width: 360, height: 270 });
equal(aspectSize({ width: 2450, height: 500 }, landscape, 'width', min, area),
    { width: 1600, height: 900 });
equal(aspectSize(frame, 1, 'width', { width: 300, height: 180 }, { width: 400, height: 200 }),
    null);
// Rounding the perpendicular side on an edge drag must never cross a client limit.
equal(aspectSize({ width: 305, height: 162 }, landscape, 'width', min, { width: 305, height: 600 }, true),
    { width: 305, height: 172 });
equal(aspectSize({ width: 162, height: 305 }, 9 / 16, 'height', min, { width: 600, height: 305 }, true),
    { width: 172, height: 305 });
for (const ratio of [landscape, 9 / 16, 1, 4 / 3, 21 / 9]) {
    for (const axis of ['height', 'width', 'corner']) {
        for (let limit = 160; limit <= 480; limit++) {
            const bounds = { width: limit, height: limit };
            const large = aspectSize(area, ratio, axis, min, bounds, true);
            const small = aspectSize(min, ratio, axis, bounds, area, true);
            equal(large.width <= limit && large.height <= limit, true);
            equal(small.width >= limit && small.height >= limit, true);
        }
    }
}
for (const ratio of [landscape, 9 / 16, 1, 4 / 3]) {
    for (const axis of ['height', 'width', 'corner']) {
        let previous = 0;
        for (let i = 0; i < 250; i++) {
            const request = {
                width: axis === 'height' ? 320 : 320 + i,
                height: axis === 'width' ? 180 : 180 + i,
            };
            const { width, height } = aspectSize(request, ratio, axis, min, area, true);
            equal(Math.abs(width - height * ratio) <= 0.501 * Math.max(1, ratio), true);
            equal(width >= previous, true);
            previous = width;
        }
    }
}
console.log('Aspect ratio tests passed');
