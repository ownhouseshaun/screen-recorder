;; The one thing that takes the time in the networks: for each of n moments, all `from` numbers times a table, for each of `to` results. Sixteen numbers at a time.
;; `from` is a multiple of four.
(module
  (memory (export "memory") 1)
  (func (export "blend") (param $n i32) (param $from i32) (param $to i32) (param $x i32) (param $w i32) (param $b i32) (param $out i32)
    (local $j i32) (local $p i32) (local $q i32) (local $end i32) (local $end16 i32) (local $row i32)
    (local $s0 v128) (local $s1 v128) (local $s2 v128) (local $s3 v128)
    (local.set $row (i32.shl (local.get $from) (i32.const 2)))
    (block $done
      (loop $moments
        (br_if $done (i32.eqz (local.get $n)))
        (local.set $j (i32.const 0))
        (local.set $q (local.get $w))
        (loop $results
          (local.set $p (local.get $x))
          (local.set $end (i32.add (local.get $x) (local.get $row)))
          (local.set $end16 (i32.add (local.get $x) (i32.and (local.get $row) (i32.const -64))))
          (local.set $s0 (f32x4.replace_lane 0 (v128.const f32x4 0 0 0 0) (f32.load (i32.add (local.get $b) (i32.shl (local.get $j) (i32.const 2))))))
          (local.set $s1 (v128.const f32x4 0 0 0 0))
          (local.set $s2 (v128.const f32x4 0 0 0 0))
          (local.set $s3 (v128.const f32x4 0 0 0 0))
          (block $no16
            (loop $sixteen
              (br_if $no16 (i32.ge_u (local.get $p) (local.get $end16)))
              (local.set $s0 (f32x4.add (local.get $s0) (f32x4.mul (v128.load (local.get $p)) (v128.load (local.get $q)))))
              (local.set $s1 (f32x4.add (local.get $s1) (f32x4.mul (v128.load offset=16 (local.get $p)) (v128.load offset=16 (local.get $q)))))
              (local.set $s2 (f32x4.add (local.get $s2) (f32x4.mul (v128.load offset=32 (local.get $p)) (v128.load offset=32 (local.get $q)))))
              (local.set $s3 (f32x4.add (local.get $s3) (f32x4.mul (v128.load offset=48 (local.get $p)) (v128.load offset=48 (local.get $q)))))
              (local.set $p (i32.add (local.get $p) (i32.const 64)))
              (local.set $q (i32.add (local.get $q) (i32.const 64)))
              (br $sixteen)))
          (block $no4
            (loop $four
              (br_if $no4 (i32.ge_u (local.get $p) (local.get $end)))
              (local.set $s0 (f32x4.add (local.get $s0) (f32x4.mul (v128.load (local.get $p)) (v128.load (local.get $q)))))
              (local.set $p (i32.add (local.get $p) (i32.const 16)))
              (local.set $q (i32.add (local.get $q) (i32.const 16)))
              (br $four)))
          (local.set $s0 (f32x4.add (f32x4.add (local.get $s0) (local.get $s1)) (f32x4.add (local.get $s2) (local.get $s3))))
          (f32.store (local.get $out)
            (f32.add (f32.add (f32x4.extract_lane 0 (local.get $s0)) (f32x4.extract_lane 1 (local.get $s0)))
                     (f32.add (f32x4.extract_lane 2 (local.get $s0)) (f32x4.extract_lane 3 (local.get $s0)))))
          (local.set $out (i32.add (local.get $out) (i32.const 4)))
          (local.set $j (i32.add (local.get $j) (i32.const 1)))
          (br_if $results (i32.lt_u (local.get $j) (local.get $to))))
        (local.set $x (i32.add (local.get $x) (local.get $row)))
        (local.set $n (i32.sub (local.get $n) (i32.const 1)))
        (br $moments)))))
