// reads part of an OpenStreetMap planet file on stdin, prints the lane tags of every road: arg = bytes in which a block may start
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <zlib.h>
typedef unsigned char u8; typedef unsigned long long u64; using namespace std;
static u64 vi(const u8*&p){u64 r=0;int s=0;u8 c;do{c=*p++;r|=(u64)(c&127)<<s;s+=7;}while(c&128);return r;}
struct S{const u8*p;size_t n;};
static bool fld(const u8*&p,const u8*e,int&f,u64&v,S&s){if(p>=e)return false;u64 k=vi(p);f=k>>3;int w=k&7;if(w==0)v=vi(p);else if(w==2){s.n=vi(p);s.p=p;p+=s.n;}else if(w==5)p+=4;else p+=8;return true;}
const char*K[]={"highway","lanes","lanes:forward","lanes:backward","turn:lanes","turn:lanes:forward","turn:lanes:backward","oneway","lanes:both_ways","width"};const int NK=10;
static void block(const u8*b,size_t n){const u8*p=b,*e=b+n;int f;u64 v;S s;vector<S>st,g;
 while(fld(p,e,f,v,s)){if(f==1){const u8*q=s.p,*qe=q+s.n;int f2;S t;while(fld(q,qe,f2,v,t))if(f2==1)st.push_back(t);}else if(f==2)g.push_back(s);}
 vector<signed char> kk(st.size(),-1);bool any=false;for(size_t i=0;i<st.size();i++)for(int j=0;j<NK;j++)if(st[i].n==strlen(K[j])&&!memcmp(st[i].p,K[j],st[i].n)){kk[i]=j;if(j&&j!=7&&j!=9)any=true;}
 if(!any)return;
 for(auto&x:g){const u8*q=x.p,*qe=q+x.n;S w;while(fld(q,qe,f,v,w)){if(f!=3)continue;const u8*r=w.p,*re=r+w.n;S a,ks{0,0},vs{0,0};u64 id=0;while(fld(r,re,f,v,a)){if(f==1)id=v;else if(f==2)ks=a;else if(f==3){vs=a;break;}}
  if(!ks.n)continue;S o[NK]={};bool has=false;const u8*k=ks.p,*ke=k+ks.n,*vv=vs.p;while(k<ke){u64 ki=vi(k),vl=vi(vv);int j=kk[ki];if(j>=0){o[j]=st[vl];if(j&&j!=7&&j!=9)has=true;}}
  if(!has||!o[0].n)continue;printf("%llu",id);for(int j=0;j<NK;j++){putchar('\t');for(size_t i=0;i<o[j].n;i++){u8 c=o[j].p[i];putchar(c<32?' ':c);}}putchar('\n');}}}
int main(int c,char**a){u64 lim=strtoull(a[1],0,10),pos=0;vector<u8>b(1<<20),raw;size_t have=0;auto need=[&](size_t n){if(b.size()<n)b.resize(n);while(have<n){size_t r=fread(b.data()+have,1,n-have,stdin);if(!r)return false;have+=r;}return true;};auto drop=[&](size_t n){memmove(b.data(),b.data()+n,have-n);have-=n;pos+=n;};
 need(24);const char sig[]="\x0a\x07OSMData";for(;;){need(1<<20);u8*q=(u8*)memmem(b.data(),have,sig,9);if(q&&q-b.data()>=4){drop(q-b.data()-4);break;}if(have<32)return 1;drop(have-16);}
 u64 nb=0;while(pos<lim&&need(4)){size_t h=b[0]<<24|b[1]<<16|b[2]<<8|b[3];if(h>70000)return 2;if(!need(4+h))break;const u8*p=b.data()+4,*e=p+h;int f;u64 v,ds=0;S s;while(fld(p,e,f,v,s))if(f==3)ds=v;size_t t=4+h+ds;if(!need(t)){fprintf(stderr,"cut\n");return 3;}
  p=b.data()+4+h;e=b.data()+t;u64 rs=0;S z{0,0};while(fld(p,e,f,v,s)){if(f==2)rs=v;if(f==3)z=s;}raw.resize(rs);uLongf L=rs;if(!z.p||uncompress(raw.data(),&L,z.p,z.n)!=Z_OK){fprintf(stderr,"bad block\n");return 4;}block(raw.data(),L);nb++;drop(t);}
 fprintf(stderr,"%llu blocks\n",nb);return 0;}
