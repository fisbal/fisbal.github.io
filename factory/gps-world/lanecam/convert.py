# TwinLiteNet (MIT) -> ONNX, then run on the repo's own sample pictures
import sys,torch,time,glob,cv2,numpy as np
sys.path.insert(0,'tl/TwinLiteNet-main')
from model import TwinLite as net
m=net.TwinLiteNet()
sd=torch.load('tl/TwinLiteNet-main/pretrained/best.pth',map_location='cpu',weights_only=True)
m.load_state_dict({k.replace('module.','',1):v for k,v in sd.items()});m.eval()
class Wrap(torch.nn.Module):
    def __init__(self,m):
        super().__init__();self.m=m
    def forward(self,x):
        a,b=self.m(x)
        return a[:,1:]-a[:,:1],b[:,1:]-b[:,:1]
torch.onnx.export(Wrap(m),torch.zeros(1,3,360,640),'lane.onnx',input_names=['x'],output_names=['road','line'],opset_version=13,dynamo=False)
import onnxruntime as ort
so=ort.SessionOptions();so.intra_op_num_threads=1
s=ort.InferenceSession('lane.onnx',so)
fs=sorted(glob.glob('tl/TwinLiteNet-main/images/*'))[:6];T=[]
print(len(fs))
for i,f in enumerate(fs):
    im=cv2.resize(cv2.imread(f),(640,360));t=time.time()
    r,l=s.run(None,{'x':(im[:,:,::-1].transpose(2,0,1)[None]/255).astype(np.float32)});T.append(time.time()-t)
    o=im.copy();o[r[0,0]>0,0]=255;o[l[0,0]>0]=(0,255,0);cv2.imwrite(f'o{i}.png',o)
print('seconds per picture, 1 core',np.median(T))
