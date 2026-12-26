from PIL import Image,ImageDraw,ImageFont
import numpy as np
im=Image.new('L',(512,256),0); d=ImageDraw.Draw(im); f=ImageFont.truetype('C:/Windows/Fonts/ariblk.ttf',150); d.text((256,128),'308',255,font=f,anchor='mm'); np.save('t308.npy',np.array(im)/255.)
