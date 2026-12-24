// Plain versions of the Accelerate calls the pronunciation model uses, so it can be tested on Linux.
#if !canImport(Accelerate)
import Foundation
typealias vDSP_Length = UInt
typealias vDSP_Stride = Int
typealias P = UnsafePointer<Float>
typealias M = UnsafeMutablePointer<Float>
enum CBLAS_ORDER { case row }; enum CBLAS_TRANSPOSE { case no, yes }
let CblasRowMajor = CBLAS_ORDER.row, CblasNoTrans = CBLAS_TRANSPOSE.no, CblasTrans = CBLAS_TRANSPOSE.yes
func cblas_sgemm(_: CBLAS_ORDER, _ ta: CBLAS_TRANSPOSE, _ tb: CBLAS_TRANSPOSE, _ m: Int32, _ n: Int32, _ k: Int32, _ al: Float, _ a: P, _ lda: Int32, _ b: P, _ ldb: Int32, _ be: Float, _ c: M, _ ldc: Int32) {
    for i in 0..<Int(m) { for j in 0..<Int(n) {
        var s: Float = 0
        for l in 0..<Int(k) { s += (ta == .no ? a[i * Int(lda) + l] : a[l * Int(lda) + i]) * (tb == .no ? b[l * Int(ldb) + j] : b[j * Int(ldb) + l]) }
        c[i * Int(ldc) + j] = al * s + (be == 0 ? 0 : be * c[i * Int(ldc) + j])
    } }
}
func cblas_sgemv(_: CBLAS_ORDER, _ t: CBLAS_TRANSPOSE, _ m: Int32, _ n: Int32, _ al: Float, _ a: P, _ lda: Int32, _ x: P, _: Int32, _ be: Float, _ y: M, _: Int32) {
    let rows = t == .no ? Int(m) : Int(n), cols = t == .no ? Int(n) : Int(m)
    for i in 0..<rows { var s: Float = 0; for j in 0..<cols { s += (t == .no ? a[i * Int(lda) + j] : a[j * Int(lda) + i]) * x[j] }; y[i] = al * s + (be == 0 ? 0 : be * y[i]) }
}
func vDSP_vadd(_ a: P, _: Int, _ b: P, _: Int, _ c: M, _: Int, _ n: UInt) { for i in 0..<Int(n) { c[i] = a[i] + b[i] } }
func vDSP_vma(_ a: P, _: Int, _ b: P, _: Int, _ c: P, _: Int, _ d: M, _: Int, _ n: UInt) { for i in 0..<Int(n) { d[i] = a[i] * b[i] + c[i] } }
func vDSP_vsadd(_ a: P, _: Int, _ b: P, _ c: M, _: Int, _ n: UInt) { let v = b.pointee; for i in 0..<Int(n) { c[i] = a[i] + v } }
func vDSP_vsmul(_ a: P, _: Int, _ b: P, _ c: M, _: Int, _ n: UInt) { let v = b.pointee; for i in 0..<Int(n) { c[i] = a[i] * v } }
func vDSP_vsdiv(_ a: P, _: Int, _ b: P, _ c: M, _: Int, _ n: UInt) { let v = b.pointee; for i in 0..<Int(n) { c[i] = a[i] / v } }
func vDSP_vthres(_ a: P, _: Int, _ b: P, _ c: M, _: Int, _ n: UInt) { let v = b.pointee; for i in 0..<Int(n) { c[i] = a[i] >= v ? a[i] : 0 } }
func vDSP_maxv(_ a: P, _: Int, _ c: M, _ n: UInt) { var m = -Float.infinity; for i in 0..<Int(n) { m = max(m, a[i]) }; c.pointee = m }
func vDSP_maxvi(_ a: P, _: Int, _ c: M, _ k: UnsafeMutablePointer<UInt>, _ n: UInt) { var m = -Float.infinity; for i in 0..<Int(n) where a[i] > m { m = a[i]; k.pointee = UInt(i) }; c.pointee = m }
func vDSP_sve(_ a: P, _: Int, _ c: M, _ n: UInt) { var s: Float = 0; for i in 0..<Int(n) { s += a[i] }; c.pointee = s }
func vDSP_svesq(_ a: P, _: Int, _ c: M, _ n: UInt) { var s: Float = 0; for i in 0..<Int(n) { s += a[i] * a[i] }; c.pointee = s }
func vDSP_meanv(_ a: P, _: Int, _ c: M, _ n: UInt) { var s: Float = 0; for i in 0..<Int(n) { s += a[i] }; c.pointee = s / Float(n) }
func vvexpf(_ y: M, _ x: P, _ n: UnsafePointer<Int32>) { for i in 0..<Int(n.pointee) { y[i] = expf(x[i]) } }
#endif
