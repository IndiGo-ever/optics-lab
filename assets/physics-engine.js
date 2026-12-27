/**
 * ============================================================
 *  统一波动光学数值计算引擎
 *  Unified Fraunhofer Diffraction Engine
 * ============================================================
 *
 *  物理原理：
 *  ─────────
 *  所有远场衍射现象（夫琅禾费衍射）遵循同一个积分公式：
 *
 *    U(x) ∝ ∫ A(ξ) · exp(-i·k·x·ξ / L) dξ
 *
 *  其中：
 *    - A(ξ)：孔径函数（aperture function），描述孔径上各点的透射率
 *    - k = 2π/λ：波数
 *    - x：观察屏上的位置
 *    - L：孔径到屏幕的距离
 *    - ξ：孔径平面上的坐标
 *
 *  观察到的光强就是复振幅的模平方：I(x) = |U(x)|²
 *
 *  关键洞察（傅里叶光学核心定理）：
 *    夫琅禾费衍射图样 = 孔径函数的傅里叶变换的模平方
 *    I(x) = |ℱ{A(ξ)}|²   （在 f = x/(λL) 处取值）
 *
 *  不同实验在这个框架下的统一描述：
 *  ┌──────────┬──────────────────────────────────────┐
 *  │ 实验     │ 孔径函数 A(ξ)                         │
 *  ├──────────┼──────────────────────────────────────┤
 *  │ 单缝衍射 │ rect(ξ/a)     — 宽度为 a 的矩形函数   │
 *  │ 双缝干涉 │ rect((ξ-d/2)/a) + rect((ξ+d/2)/a)     │
 *  │ 圆孔衍射 │ circ(r/R)     — 半径为 R 的圆域函数   │
 *  │ 光栅衍射 │ comb(ξ/d) * rect(ξ/(N*d))             │
 *  │          │   — 梳状函数（间距d）× 有限包络       │
 *  └──────────┴──────────────────────────────────────┘
 *
 *  数值实现：
 *  ─────────
 *  将孔径离散为 N 个次级子波源（惠更斯-菲涅尔原理），
 *  对每个观察点 x，叠加所有子波的复振幅贡献：
 *
 *    I(x) = |Σⱼ A(ξⱼ) · exp(i·k·rⱼ)|² / |Σⱼ A(ξⱼ)|²
 *
 *  其中 rⱼ = √(L² + (x - ξⱼ)²) 是光源到观察点的精确路径长度。
 *  使用精确 r 而非远场近似，使得该引擎同时适用于菲涅尔（近场）和
 *  夫琅禾费（远场）两种衍射区域。
 *
 *  性能说明：
 *  ─────────
 *  - 1D 积分（单缝、双缝、光栅）：O(N_points × N_sources)，浏览器中实时可运行
 *  - 2D 积分（圆孔）：O(N²_points × N²_sources)，在浏览器中太重，
 *    因此圆孔使用解析艾里公式 [2J₁(α)/α]²，该公式本身也是夫琅禾费
 *    积分在圆域孔径下的精确解析解，物理上完全等价
 *
 *  @version 2.0 — 统一架构
 *  @license MIT
 */

// ============================================================
//  第1部分：核心数值积分器
// ============================================================

/**
 * 1D 夫琅禾费/菲涅尔衍射数值积分
 *
 * 对所有孔径类型（单缝、双缝、光栅等线状孔径）统一适用。
 * 对孔径进行 N 点离散化，叠加复振幅。
 *
 * @param {number} x        - 观察屏上的位置（单位：米）
 * @param {number} lambda   - 光源波长（单位：米）
 * @param {number} L        - 孔径到屏幕的距离（单位：米）
 * @param {function} apertureFn - 孔径函数 A(ξ)，输入位置 ξ（米），输出透射率 [0, 1]
 * @param {number} xiMin    - 孔径采样范围下界（米）
 * @param {number} xiMax    - 孔径采样范围上界（米）
 * @param {number} N        - 离散采样点数（越大越精确，但越慢）
 * @returns {number}        - 归一化光强 I(x) ∈ [0, 1]
 */
function computeFraunhofer1D(x, lambda, L, apertureFn, xiMin, xiMax, N) {
    let realPart = 0.0;
    let imagPart = 0.0;
    let totalWeight = 0.0;
    const dXi = (xiMax - xiMin) / N;

    for (let i = 0; i < N; i++) {
        // 中点法则：每个子区间的中点作为采样点
        const xi = xiMin + (i + 0.5) * dXi;
        const transmission = apertureFn(xi);

        // 跳过完全不透光的点（性能优化 + 避免无效计算）
        if (transmission === 0.0) continue;

        // 精确路径长度（非远场近似，适用于菲涅尔区也适用于夫琅禾费区）
        const r = Math.sqrt(L * L + (x - xi) * (x - xi));
        const phase = (2.0 * Math.PI * r) / lambda;

        realPart += transmission * Math.cos(phase);
        imagPart += transmission * Math.sin(phase);
        totalWeight += transmission;
    }

    if (totalWeight === 0.0) return 0.0;

    // 复振幅的模平方，按总透射权重归一化
    const intensity = (realPart * realPart + imagPart * imagPart) / (totalWeight * totalWeight);
    return intensity;
}

/**
 * 批量计算 1D 衍射光强分布
 *
 * 生成观察屏上等间距分布的 points 个位置的光强值。
 * 适用于绘制光强分布曲线（Chart.js）和条纹渲染（Canvas）。
 *
 * @param {object} params - 参数对象
 * @param {number} params.lambda   - 波长（米）
 * @param {number} params.L        - 屏距（米）
 * @param {function} params.apertureFn - 孔径函数
 * @param {number} params.xiMin    - 孔径下界（米）
 * @param {number} params.xiMax    - 孔径上界（米）
 * @param {number} params.N        - 孔径采样点数（默认 100）
 * @param {number} params.xMin     - 屏幕观察范围下界（米）
 * @param {number} params.xMax     - 屏幕观察范围上界（米）
 * @param {number} params.points   - 屏幕采样点数（默认 200）
 * @returns {Array<{x: number, intensity: number}>} - 光强分布数据
 */
function computeIntensityProfile(params) {
    const {
        lambda, L, apertureFn,
        xiMin, xiMax, N = 100,
        xMin, xMax, points = 200
    } = params;

    const result = [];
    const dx = (xMax - xMin) / points;

    for (let i = 0; i <= points; i++) {
        const x = xMin + i * dx;
        const intensity = computeFraunhofer1D(x, lambda, L, apertureFn, xiMin, xiMax, N);
        result.push({ x, intensity });
    }

    return result;
}

// ============================================================
//  第2部分：预置孔径函数库
//  （新增实验只需在此添加新的孔径函数）
// ============================================================

const Aperture = {

    /**
     * 单缝孔径函数
     *
     * 物理模型：宽度为 a 的单条狭缝，缝内完全透光，缝外完全不透光。
     * 数学形式：rect(ξ/a) —— 矩形函数
     *
     * 傅里叶变换 → sinc 函数（这正是单缝衍射的 sinc² 强度分布）
     *
     * @param {number} a - 缝宽（米）
     * @returns {function} - 孔径函数 A(ξ)
     */
    singleSlit: function(a) {
        const halfA = a / 2;
        return function(xi) {
            return (Math.abs(xi) <= halfA) ? 1.0 : 0.0;
        };
    },

    /**
     * 双缝孔径函数
     *
     * 物理模型：两条宽度均为 a 的狭缝，中心间距为 d。
     * 数学形式：rect((ξ-d/2)/a) + rect((ξ+d/2)/a)
     *
     * 傅里叶变换 → cos 调制 × sinc 包络
     * → 这正是 "双缝干涉条纹（cos²）× 单缝衍射包络（sinc²）" 的数学本质
     *
     * @param {number} a - 每条缝的宽度（米）
     * @param {number} d - 两条缝中心的间距（米）
     * @returns {function} - 孔径函数 A(ξ)
     */
    doubleSlit: function(a, d) {
        const halfA = a / 2;
        const halfD = d / 2;
        return function(xi) {
            const inLeft  = (Math.abs(xi - halfD) <= halfA) ? 1.0 : 0.0;
            const inRight = (Math.abs(xi + halfD) <= halfA) ? 1.0 : 0.0;
            return inLeft || inRight ? 1.0 : 0.0;
        };
    },

    /**
     * 光栅孔径函数
     *
     * 物理模型：N_lines 条等间距等宽度的狭缝，缝宽 a，间距 d。
     * 数学形式：Σ_{n=0}^{N-1} rect((ξ - n·d + (N-1)d/2) / a)
     *          —— 梳状函数（comb）× 有限包络
     *
     * 傅里叶变换 → [sin(N·δ/2) / sin(δ/2)]² × sinc²(α)
     * → 多缝干涉主极大（锐利）× 单缝衍射包络（调制）
     *
     * @param {number} a       - 每条缝的宽度（米）
     * @param {number} d       - 相邻缝间距（光栅常数）（米）
     * @param {number} N_lines - 总刻线数
     * @returns {function} - 孔径函数 A(ξ)
     */
    grating: function(a, d, N_lines) {
        const halfA = a / 2;
        // 光栅中心对齐到原点
        const totalWidth = (N_lines - 1) * d;
        const offset = totalWidth / 2;

        return function(xi) {
            for (let n = 0; n < N_lines; n++) {
                const center = n * d - offset;
                if (Math.abs(xi - center) <= halfA) {
                    return 1.0;
                }
            }
            return 0.0;
        };
    },

    /**
     * 圆孔孔径函数（2D）
     *
     * 物理模型：直径为 D 的圆形孔径。
     * 数学形式：circ(r / (D/2))，其中 r = √(ξ² + η²)
     *
     * 傅里叶变换 → J₁ 贝塞尔函数 → 艾里斑（Airy pattern）
     * → I(θ) = [2J₁(πD sinθ / λ) / (πD sinθ / λ)]²
     *
     * 注意：这是 2D 函数，用于 2D 数值积分。
     * 实际渲染中通常使用解析 Airy 公式替代以节省性能。
     *
     * @param {number} D - 圆孔直径（米）
     * @returns {function} - 孔径函数 A(ξ, η)，两个参数分别为 x 和 y 坐标（米）
     */
    circular: function(D) {
        const radius = D / 2;
        const radiusSq = radius * radius;
        return function(xi, eta) {
            return (xi * xi + eta * eta <= radiusSq) ? 1.0 : 0.0;
        };
    }
};

// ============================================================
//  第3部分：解析公式（作为参考和性能优化）
//  每个解析公式都是夫琅禾费积分在特定孔径下的精确解
// ============================================================

const Analytical = {

    /**
     * 单缝衍射解析解
     * I(x) = sinc²(π·a·x / (λ·L))
     * 其中 sinc(u) = sin(u)/u
     *
     * 来源：A(ξ)=rect(ξ/a) → ℱ → sinc
     */
    singleSlit: function(x, lambda, a, L) {
        const u = (Math.PI * a * x) / (lambda * L);
        if (Math.abs(u) < 1e-10) return 1.0;  // x→0 极限
        const sinc = Math.sin(u) / u;
        return sinc * sinc;
    },

    /**
     * 双缝干涉 × 单缝衍射解析解
     * I(x) = cos²(π·d·x/(λ·L)) × sinc²(π·a·x/(λ·L))
     *
     * 来源：A(ξ)=rect((ξ-d/2)/a)+rect((ξ+d/2)/a) → ℱ → cos×sinc
     */
    doubleSlit: function(x, lambda, a, d, L) {
        const u = (Math.PI * a * x) / (lambda * L);
        const sinc = (Math.abs(u) < 1e-10) ? 1.0 : Math.sin(u) / u;
        const cosTerm = Math.cos((Math.PI * d * x) / (lambda * L));
        return cosTerm * cosTerm * sinc * sinc;
    },

    /**
     * 圆孔衍射解析解（1D 径向）
     * I(r) = [2·J₁(α) / α]²
     * 其中 α = π·D·r / (λ·L)
     *
     * 来源：A(ρ)=circ(ρ/R) → ℱ → J₁(α)/α（一阶贝塞尔函数）
     *
     * @param {number} r - 观察点到中心的径向距离（米）
     * @param {number} lambda - 波长（米）
     * @param {number} D - 圆孔直径（米）
     * @param {number} L - 屏距（米）
     * @returns {number} - 归一化光强
     */
    circularAiry: function(r, lambda, D, L) {
        const alpha = (Math.PI * D * r) / (lambda * L);
        if (alpha < 1e-10) return 1.0;
        const j1 = _besselJ1(alpha);
        const value = 2.0 * j1 / alpha;
        return value * value;
    },

    /**
     * 光栅衍射解析解
     * I(x) = [sin(N·δ/2) / sin(δ/2)]² × sinc²(α)
     * 其中 δ = 2π·d·x/(λ·L), α = π·a·x/(λ·L)
     *
     * 来源：A(ξ)=Σₙ rect((ξ-nd)/a) → ℱ → 干涉因子 × 衍射包络
     */
    grating: function(x, lambda, a, d, N_lines, L) {
        const delta = (2.0 * Math.PI * d * x) / (lambda * L);
        const alpha = (Math.PI * a * x) / (lambda * L);

        // 单缝衍射包络
        const sinc = (Math.abs(alpha) < 1e-10) ? 1.0 : Math.sin(alpha) / alpha;

        // 多缝干涉因子
        let interference;
        if (Math.abs(Math.sin(delta / 2)) < 1e-10) {
            // δ/2 → mπ 时，干涉因子 → N²（主极大）
            interference = N_lines * N_lines;
        } else {
            interference = Math.pow(
                Math.sin(N_lines * delta / 2) / Math.sin(delta / 2),
                2
            );
        }

        // 归一化：除以 N² 使主极大峰值为 1
        return (sinc * sinc * interference) / (N_lines * N_lines);
    }
};

// 一阶贝塞尔函数 J₁(x)（泰勒级数展开，用于 Airy 公式）
function _besselJ1(x) {
    if (x === 0) return 0;
    let sum = 0;
    let term = x / 2;  // 级数第一项
    let m = 0;
    while (Math.abs(term) > 1e-12 && m < 30) {
        sum += term;
        m++;
        term = -term * (x * x / 4) / (m * (m + 1));
    }
    return sum;
}

// 导出全局函数和对象（兼容浏览器环境）
// 使所有实验页面通过 <script src="../assets/physics-engine.js"> 引入后即可使用
window.computeFraunhofer1D    = computeFraunhofer1D;
window.computeIntensityProfile = computeIntensityProfile;
window.Aperture               = Aperture;
window.Analytical             = Analytical;
