
/**
 * Height correction coefficients used by rocket and artillery simulations.
 * The source table uses half-open altitude intervals: [height1, height2).
 */
const coefficient = [
        {
            "BaseID": 73,
            "height2": "500",
            "height1": "0",
            "coefficient": "1",
            "id": 1,
            "type": "37mm高炮"
        },
        {
            "BaseID": 73,
            "height2": "1000",
            "height1": "500",
            "coefficient": "1.04",
            "id": 2,
            "type": "37mm高炮"
        },
        {
            "BaseID": 73,
            "height2": "1500",
            "height1": "1000",
            "coefficient": "1.08",
            "id": 3,
            "type": "37mm高炮"
        },
        {
            "BaseID": 73,
            "height2": "2000",
            "height1": "1500",
            "coefficient": "1.13",
            "id": 4,
            "type": "37mm高炮"
        },
        {
            "BaseID": 73,
            "height2": "2500",
            "height1": "2000",
            "coefficient": "1.17",
            "id": 5,
            "type": "37mm高炮"
        },
        {
            "BaseID": 73,
            "height2": "3000",
            "height1": "2500",
            "coefficient": "1.22",
            "id": 6,
            "type": "37mm高炮"
        },
        {
            "BaseID": 73,
            "height2": "3500",
            "height1": "3000",
            "coefficient": "1.28",
            "id": 7,
            "type": "37mm高炮"
        },
        {
            "BaseID": 73,
            "height2": "4000",
            "height1": "3500",
            "coefficient": "1.33",
            "id": 8,
            "type": "37mm高炮"
        },
        {
            "BaseID": 73,
            "height2": "10000",
            "height1": "4000",
            "coefficient": "1.40",
            "id": 9,
            "type": "37mm高炮"
        },
        {
            "BaseID": 73,
            "height2": "500",
            "height1": "0",
            "coefficient": "1",
            "id": 10,
            "type": "火箭*"
        },
        {
            "BaseID": 73,
            "height2": "1000",
            "height1": "500",
            "coefficient": "1.05",
            "id": 11,
            "type": "火箭*"
        },
        {
            "BaseID": 73,
            "height2": "1500",
            "height1": "1000",
            "coefficient": "1.10",
            "id": 12,
            "type": "火箭*"
        },
        {
            "BaseID": 73,
            "height2": "2000",
            "height1": "1500",
            "coefficient": "1.15",
            "id": 13,
            "type": "火箭*"
        },
        {
            "BaseID": 73,
            "height2": "2500",
            "height1": "2000",
            "coefficient": "1.20",
            "id": 14,
            "type": "火箭*"
        },
        {
            "BaseID": 73,
            "height2": "5000",
            "height1": "2500",
            "coefficient": "1.25",
            "id": 15,
            "type": "火箭*"
    }
];

const TYPE_ALIASES = new Map([
    ["rocket", "火箭*"],
    ["火箭", "火箭*"],
    ["火箭*", "火箭*"],
    ["artillery", "37mm高炮"],
    ["cannon", "37mm高炮"],
    ["高炮", "37mm高炮"],
    ["37mm高炮", "37mm高炮"]
]);

/** Normalize UI/API aliases to the names used by the coefficient table. */
export function normalizeCoefficientType(type) {
    const value = String(type ?? "火箭*").trim();
    return TYPE_ALIASES.get(value.toLowerCase()) || TYPE_ALIASES.get(value) || value;
}

/**
 * Find the coefficient row for a launch-point altitude. Values outside the
 * configured range are clamped to the nearest available interval.
 */
export function getTrajectoryCoefficient(type, altitude, table = coefficient) {
    const normalizedType = normalizeCoefficientType(type);
    const numericAltitude = Number(altitude);
    if (!Number.isFinite(numericAltitude)) {
        throw new TypeError("altitude must be a finite number");
    }

    const rows = table
        .filter((item) => normalizeCoefficientType(item.type) === normalizedType)
        .map((item) => ({
            ...item,
            height1: Number(item.height1),
            height2: Number(item.height2),
            coefficient: Number(item.coefficient)
        }))
        .filter((item) => Number.isFinite(item.height1) && Number.isFinite(item.height2) && Number.isFinite(item.coefficient))
        .sort((left, right) => left.height1 - right.height1);

    if (rows.length === 0) {
        throw new RangeError(`No trajectory coefficient configured for type: ${String(type)}`);
    }

    const matched = rows.find((item) => numericAltitude >= item.height1 && numericAltitude < item.height2);
    if (matched) return matched;
    if (numericAltitude < rows[0].height1) return rows[0];
    return rows[rows.length - 1];
}

export function getTrajectoryCoefficientValue(type, altitude, table = coefficient) {
    return getTrajectoryCoefficient(type, altitude, table).coefficient;
}

export { coefficient };
export default coefficient;
