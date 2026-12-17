# Fuse LWIE recurrent output gating

[The recurrent output kernel](../../inference/src/delta_output.metal) combined head-local RMSNorm and SiLU output gating, avoiding an intermediate device buffer. Scalar fixtures exercised different heads with shared weights, extreme gates and invalid inputs. Host dispatch and Metal parity remained pending.
