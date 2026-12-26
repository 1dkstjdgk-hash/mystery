from PIL import Image,ImageDraw,ImageFont
import numpy as np
for t in('308','307'):
    im=Image.new('L',(512,256),0); d=ImageDraw.Draw(im); f=ImageFont.truetype('C:/Windows/Fonts/ariblk.ttf',150); d.text((256,128),t,255,font=f,anchor='mm'); np.save('t%s.npy'%t,np.array(im)/255.)
