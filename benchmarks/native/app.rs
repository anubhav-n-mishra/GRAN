const MOD: i64 = 2147483647;

#[cfg(library_sort)]
fn sorted(xs: &[i64]) -> Vec<i64> {
    let mut out = xs.to_vec();
    out.sort();
    out
}

#[cfg(not(library_sort))]
fn sorted(xs: &[i64]) -> Vec<i64> {
    if xs.len()<=1 {return xs.to_vec();}
    let mid=xs.len()/2;
    let a=sorted(&xs[..mid]);
    let b=sorted(&xs[mid..]);
    let (mut i,mut j)=(0,0);
    let mut out=Vec::new();
    while i<a.len() || j<b.len() {
        if j==b.len() || (i<a.len() && a[i]<=b[j]) {
            out.push(a[i]); i+=1;
        } else {out.push(b[j]); j+=1;}
    }
    out
}
fn main() {
    let args: Vec<_>=std::env::args().collect();
    if args[1]=="sales" {
        let (mut price,mut field,mut total)=(0i64,0i64,0i64);
        for c in std::fs::read(&args[2]).unwrap() {
            match c {
                b','=>{price=field; field=0;},
                b'\n'=>{total+=price*field; field=0;},
                _=>field=field*10+(c as i64)-48
            }
        }
        println!("{}",total);
        return;
    }
    let n=args[2].parse::<usize>().unwrap();
    let mut x=17i64;
    if args[1]=="compute" {
        for _ in 0..n {x=x*48271%MOD;}
        println!("{}",x);
        return;
    }
    let mut values=Vec::new();
    for _ in 0..n {x=x*48271%MOD; values.push(x);}
    let mut sum=0i64;
    for (i,value) in sorted(&values).iter().enumerate() {
        sum=(sum+value*(i as i64+1))%MOD;
    }
    println!("{}",sum);
}
