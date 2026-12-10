// Intelligent College Identity & Department Detector
// Extracts department, program level (UG/PG), batch year, year of study,
// and roll number from any FXEC email or name/roll string.

const DEPT_ALIASES = {
    it: 'IT',
    infotech: 'IT',
    cs: 'CSE',
    cse: 'CSE',
    compsci: 'CSE',
    ec: 'ECE',
    ece: 'ECE',
    ee: 'EEE',
    eee: 'EEE',
    me: 'MECH',
    mech: 'MECH',
    mechanical: 'MECH',
    ce: 'CIVIL',
    civ: 'CIVIL',
    civil: 'CIVIL',
    ad: 'AI-DS',
    ads: 'AI-DS',
    aids: 'AI-DS',
    'ai-ds': 'AI-DS',
    am: 'AI-ML',
    aml: 'AI-ML',
    aiml: 'AI-ML',
    'ai-ml': 'AI-ML',
    cb: 'CSBS',
    csb: 'CSBS',
    csbs: 'CSBS',
    mba: 'MBA',
    mca: 'MCA',
    sh: 'S&H',
    's&h': 'S&H',
    lib: 'LIB',
    pe: 'Sports & Physical Education',
    pt: 'Sports & Physical Education',
    sports: 'Sports & Physical Education'
};

const PROGRAM_LEVELS = new Set(['ug', 'pg', 'phd']);

const ORDINALS = { 1: '1st Year', 2: '2nd Year', 3: '3rd Year', 4: '4th Year', 5: '5th Year' };

const mapDept = (raw) => {
    if (!raw) return null;
    const key = String(raw).trim().toLowerCase();
    return DEPT_ALIASES[key] || null;
};

const computeYearOfStudy = (batchYear, now = new Date()) => {
    if (!batchYear || batchYear < 2000 || batchYear > 2099) return null;
    // Use IST date for academic year rollover (June = month 6)
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit'
    }).formatToParts(now);
    const curYear = Number(parts.find((p) => p.type === 'year')?.value || now.getFullYear());
    const curMonth = Number(parts.find((p) => p.type === 'month')?.value || (now.getMonth() + 1));

    // Academic year starts in June; cap at 1..4 for UG/standard programs
    const academicYear = curMonth >= 6 ? curYear : curYear - 1;
    const yr = academicYear - batchYear + 1;
    if (yr < 1) return '1st Year';
    if (yr > 4) return '4th Year';
    return ORDINALS[yr] || `${yr}th Year`;
};

const extractCollegeIdentity = ({ email = '', name = '', rollNumber = '' } = {}) => {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const localPart = cleanEmail.split('@')[0] || '';
    const tokens = localPart.split(/[._-]+/).filter(Boolean);

    let program = null;
    let batchYear = null;
    let department = null;
    let detectedRoll = rollNumber ? String(rollNumber).trim().toUpperCase() : null;
    let nameSlug = tokens[0] || null;

    // 1. Check tokens for program (ug/pg), 2-digit batch year (e.g. 24), and department code
    for (const tok of tokens) {
        if (!program && PROGRAM_LEVELS.has(tok)) {
            program = tok.toUpperCase();
            continue;
        }
        if (!batchYear && /^\d{2}$/.test(tok)) {
            const num = Number(tok);
            if (num >= 15 && num <= 45) batchYear = 2000 + num;
            continue;
        }
        if (!batchYear && /^20\d{2}$/.test(tok)) {
            batchYear = Number(tok);
            continue;
        }
        const mapped = mapDept(tok);
        if (mapped) {
            department = mapped;
        }
    }

    // 2. Check for embedded roll-number pattern in email local-part or name (e.g., 24ECR085, 24ITL012)
    const rollSources = [detectedRoll, localPart, String(name || '')].filter(Boolean);
    for (const src of rollSources) {
        const m = src.match(/\b(\d{2})([a-z]{2,5})[a-z]?\d{2,4}\b/i);
        if (m) {
            if (!detectedRoll) detectedRoll = m[0].toUpperCase();
            if (!batchYear) batchYear = 2000 + Number(m[1]);
            if (!department) department = mapDept(m[2]);
            if (!program && ['mba', 'mca'].includes(m[2].toLowerCase())) program = 'PG';
        }
    }

    // 3. Fallback: substring department hint in staff-style emails (e.g., vivekcivil@..., pe.director@...)
    if (!department && localPart) {
        for (const [alias, dept] of Object.entries(DEPT_ALIASES)) {
            if (alias.length >= 3 && localPart.includes(alias)) {
                department = dept;
                break;
            }
        }
    }

    if (!program && (department === 'MBA' || department === 'MCA')) {
        program = 'PG';
    }

    const yearOfStudy = computeYearOfStudy(batchYear);

    return {
        email: cleanEmail,
        nameSlug,
        program,
        batchYear,
        yearOfStudy,
        department,
        rollNumber: detectedRoll
    };
};

module.exports = {
    DEPT_ALIASES,
    mapDept,
    computeYearOfStudy,
    extractCollegeIdentity
};
