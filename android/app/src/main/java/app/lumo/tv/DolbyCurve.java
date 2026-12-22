package app.lumo.tv;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.container.ParsableNalUnitBitArray;
import java.nio.ByteBuffer;

// Uncompressed, single-partition Profile 5 RPU with polynomial reshaping.
@UnstableApi
final class DolbyCurve {
    final float[] pieces = new float[24 * 4];
    final float[] nonlinear = new float[9], linear = new float[9], offset = new float[3];

    void fill(java.nio.FloatBuffer table) {
        table.clear();
        int[] index = {0, 32, 64};
        for (int i=0;i<1024;i++) {
            float x = i / 1023f;
            for (int c=0;c<3;c++) {
                int k=index[c];
                while (k < 32*c+28 && x >= pieces[k+4]) k+=4;
                index[c]=k;
                table.put(Math.max(0, Math.min(1, pieces[k+1]+x*(pieces[k+2]+x*pieces[k+3]))));
            }
            table.put(1);
        }
        table.flip();
    }

    static DolbyCurve read(ByteBuffer input) {
        if (input == null) return null;
        int limit = input.limit();
        for (int i = limit - 8; i >= Math.max(input.position()+3, limit-4096); i--) {
            if (input.get(i) != 124 || input.get(i+1) != 1 || input.get(i+2) != 25
                    || input.get(i-1) != 1 || input.get(i-2) != 0 || input.get(i-3) != 0) continue;
            byte[] data = new byte[limit-i-3];
            ByteBuffer copy = input.duplicate();
            copy.position(i+3);
            copy.get(data);
            try {
                return new DolbyCurve(new ParsableNalUnitBitArray(data, 0, data.length));
            } catch (RuntimeException invalid) { return null; }
        }
        return null;
    }

    private static void require(boolean valid) {
        if (!valid) throw new IllegalArgumentException();
    }

    private DolbyCurve(ParsableNalUnitBitArray b) {
        require(b.readBits(6)==2 && b.readBits(11)==18 && b.readBits(8)==0 && b.readBit());
        b.skipBit();
        require(b.readBits(2)==0);
        int precision = b.readUnsignedExpGolombCodedInt();
        require(precision > 0 && precision <= 25);
        b.skipBits(2);
        require(b.readBit() && b.readUnsignedExpGolombCodedInt()==2);
        b.readUnsignedExpGolombCodedInt();
        b.readUnsignedExpGolombCodedInt();
        require(b.readBits(6)==1 && b.readBit() && !b.readBit());
        b.readUnsignedExpGolombCodedInt();
        require(b.readBits(2)==3);
        int[] counts = new int[3];
        for (int c=0;c<3;c++) {
            counts[c]=1+b.readUnsignedExpGolombCodedInt();
            require(counts[c]>0 && counts[c]<=8);
            int pivot=0;
            for (int k=0;k<=counts[c];k++) {
                pivot+=b.readBits(10);
                if (k<counts[c]) pieces[(8*c+k)*4]=pivot/1023f;
            }
            for (int k=counts[c];k<8;k++) pieces[(8*c+k)*4]=2f;
        }
        require(b.readBits(2)==3);
        for (int c=0;c<3;c++) for (int k=0;k<counts[c];k++) {
            require(b.readBit());
            int order=1+b.readUnsignedExpGolombCodedInt();
            require(order==2 || (order==1 && !b.readBit()));
            for (int n=0;n<=order;n++) {
                pieces[(8*c+k)*4+1+n]=b.readSignedExpGolombCodedInt()+b.readBits(precision)/(float)(1<<precision);
            }
        }
        for(int i=0;i<3;i++) b.readUnsignedExpGolombCodedInt();
        matrix(b,nonlinear,8192);
        for(int i=0;i<3;i++) offset[i]=(b.readBits(32)&0xffffffffL)/268435456f;
        matrix(b,linear,16384);
    }

    private static void matrix(ParsableNalUnitBitArray b, float[] dst, int scale) {
        for(int row=0;row<3;row++) for(int col=0;col<3;col++)
            dst[col*3+row]=(short)b.readBits(16)/(float)scale;
    }
}
