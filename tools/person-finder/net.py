import torch, timm, torch.nn as nn, torch.nn.functional as F
def dw(i, o, k=3): return nn.Sequential(nn.Conv2d(i, i, k, padding=k // 2, groups=i, bias=False), nn.BatchNorm2d(i), nn.ReLU(inplace=True), nn.Conv2d(i, o, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))
def pt(i, o): return nn.Sequential(nn.Conv2d(i, o, 1, bias=False), nn.BatchNorm2d(o))
class Person(nn.Module):
    """A small eye (MobileNetV4, Apache 2.0) and, from coarse to fine, what of it is the person."""
    def __init__(s, pretrained=True, ch=(24, 32, 48, 72, 112)):
        super().__init__(); s.eye = timm.create_model('mobilenetv4_conv_small.e2400_r224_in1k', pretrained=pretrained, features_only=True); c = s.eye.feature_info.channels()
        s.top = nn.Sequential(pt(c[4], ch[4]), nn.ReLU(inplace=True)); s.all = nn.Sequential(nn.AdaptiveAvgPool2d(1), nn.Conv2d(ch[4], ch[4], 1), nn.Hardsigmoid())
        s.mix4 = nn.Sequential(dw(ch[4], ch[4], 5), dw(ch[4], ch[3], 5)); s.side = nn.ModuleList([pt(c[3], ch[3]), pt(c[2], ch[2]), pt(c[1], ch[1]), pt(c[0], ch[0])])
        s.mix = nn.ModuleList([nn.Sequential(dw(ch[3], ch[3], 5), dw(ch[3], ch[2], 3)), nn.Sequential(dw(ch[2], ch[2], 5), dw(ch[2], ch[1], 3)), nn.Sequential(dw(ch[1], ch[1], 3), dw(ch[1], ch[0], 3)), dw(ch[0], 16, 3)])
        s.coarse = nn.Conv2d(ch[1], 1, 1); s.fine = nn.Sequential(nn.Conv2d(19, 12, 3, padding=1, bias=False), nn.BatchNorm2d(12), nn.ReLU(inplace=True), nn.Conv2d(12, 1, 3, padding=1))
        s.register_buffer('m', torch.tensor([.485, .456, .406]).view(1, 3, 1, 1)); s.register_buffer('d', torch.tensor([.229, .224, .225]).view(1, 3, 1, 1))
    def forward(s, rgb, both=False):
        x = (rgb - s.m) / s.d; f = s.eye(x); up = lambda t: F.interpolate(t, scale_factor=2, mode='bilinear', align_corners=False)
        t = s.top(f[4]); t = s.mix4(t * s.all(t)); c = None
        for k in range(4):
            t = s.mix[k](F.relu(up(t) + s.side[k](f[3 - k])))
            if k == 1: c = s.coarse(t)
        o = s.fine(torch.cat([up(t), x], 1)); return (o, c) if both else torch.sigmoid(o)
if __name__ == '__main__':
    import time; m = Person().eval(); x = torch.rand(1, 3, 224, 384); print(sum(p.numel() for p in m.parameters()) / 1e6, 'M'); torch.set_num_threads(1)
    with torch.no_grad(): m(x); t = time.time(); [m(x) for _ in range(5)]; print(round((time.time() - t) * 200), 'ms one thread')
    for n, (w, h) in dict(big=(384, 224), little=(256, 160)).items(): torch.onnx.export(m, torch.rand(1, 3, h, w), f'try-{n}.onnx', input_names=['rgb'], output_names=['person'], opset_version=17, dynamo=False)
