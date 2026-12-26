#include <cstdint>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>
using I = std::int64_t;
using List = std::vector<I>;
constexpr I modulus = 2147483647;

#ifdef LIBRARY_SORT
#include <algorithm>
List sorted(const List& xs, size_t start, size_t end) {
    List out(xs.begin()+start, xs.begin()+end);
    std::stable_sort(out.begin(), out.end());
    return out;
}
#else
List sorted(const List& xs, size_t start, size_t end) {
    if (start == end) return {};
    if (end-start == 1) return {xs[start]};
    auto mid = start+(end-start)/2;
    auto a = sorted(xs,start,mid);
    auto b = sorted(xs,mid,end);
    List out;
    size_t i=0, j=0;
    while(i<a.size() || j<b.size()) {
        if(j==b.size() || (i<a.size() && a[i]<=b[j])) out.push_back(a[i++]);
        else out.push_back(b[j++]);
    }
    return out;
}
#endif
int main(int argc, char** argv) {
    if(argc != 3) return 1;
    std::string mode(argv[1]);
    if(mode=="sales") {
        std::ifstream file(argv[2],std::ios::binary|std::ios::ate);
        if(!file) return 1;
        std::string data(file.tellg(),0);
        file.seekg(0);
        if(!file.read(data.data(),data.size())) return 1;
        I price=0,field=0,total=0;
        for(char c:data) {
            if(c==',') {price=field; field=0;}
            else if(c=='\n') {total+=price*field; field=0;}
            else field=field*10+c-'0';
        }
        std::cout<<total<<'\n';
        return 0;
    }
    I n=std::stoll(argv[2]),x=17;
    if(mode=="compute") {
        for(I i=0;i<n;++i) x=x*48271%modulus;
        std::cout<<x<<'\n';
        return 0;
    }
    List xs;
    for(I i=0;i<n;++i) {x=x*48271%modulus; xs.push_back(x);}
    auto result=sorted(xs,0,xs.size());
    I sum=0;
    for(I i=0;i<n;++i) sum=(sum+result[i]*(i+1))%modulus;
    std::cout<<sum<<'\n';
}
