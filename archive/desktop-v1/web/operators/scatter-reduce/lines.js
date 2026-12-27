// Source excerpts selected in ops/evidence.py
export const excerpts = {
  "bShape": {
    "file": "original/op_host/scatter_reduce.cpp",
    "start": 32,
    "lines": [
      "    const int64_t outputRows64 = self.GetDim(0);",
      "    const int64_t columns64 = self.GetDim(1);",
      "    const int64_t inputRows64 = src.GetDim(0);",
      "    if (outputRows64 <= 0 || columns64 <= 0 || inputRows64 <= 0 ||",
      "        src.GetDim(1) != columns64 || index.GetDim(0) != inputRows64 ||",
      "        index.GetDim(1) != columns64) {",
      "        return ge::GRAPH_FAILED;"
    ]
  },
  "bPlan": {
    "file": "original/op_host/scatter_reduce.cpp",
    "start": 52,
    "lines": [
      "    const uint32_t usefulGroups = (outputElements + kFloatAlign - 1U) / kFloatAlign;",
      "    const uint32_t blockDim =",
      "        std::max<uint32_t>(1, std::min<uint32_t>(usefulGroups, platform.GetCoreNumAiv()));",
      "    const uint32_t rawChunk = (outputElements + blockDim - 1U) / blockDim;",
      "    const uint32_t chunkLength = AlignUp(rawChunk, kFloatAlign);"
    ]
  },
  "bKey": {
    "file": "original/op_host/scatter_reduce.cpp",
    "start": 67,
    "lines": [
      "    context->SetBlockDim(blockDim);",
      "    context->SetTilingKey(0);",
      "    auto workspace = context->GetWorkspaceSizes(1);",
      "    workspace[0] = 0;"
    ]
  },
  "bType": {
    "file": "original/op_host/scatter_reduce.cpp",
    "start": 88,
    "lines": [
      "    if (context == nullptr || context->GetInputDataType(0) != DT_FLOAT ||",
      "        context->GetInputDataType(1) != DT_INT64 ||",
      "        context->GetInputDataType(2) != DT_FLOAT) {",
      "        return GRAPH_FAILED;",
      "    }",
      "    context->SetOutputDataType(0, DT_FLOAT);"
    ]
  },
  "bFields": {
    "file": "original/op_host/scatter_reduce_tiling.h",
    "start": 8,
    "lines": [
      "    TILING_DATA_FIELD_DEF(uint32_t, inputRows);",
      "    TILING_DATA_FIELD_DEF(uint32_t, outputRows);",
      "    TILING_DATA_FIELD_DEF(uint32_t, columns);",
      "    TILING_DATA_FIELD_DEF(uint32_t, chunkLength);",
      "    TILING_DATA_FIELD_DEF(uint32_t, tileLength);"
    ]
  },
  "hShape": {
    "file": "optimized/op_host/scatter_reduce.cpp",
    "start": 17,
    "lines": [
      "    const auto &self = context->GetInputShape(0)->GetStorageShape();",
      "    const auto &index = context->GetInputShape(1)->GetStorageShape();",
      "    const auto &src = context->GetInputShape(2)->GetStorageShape();",
      "    const bool compactRows = index.GetDimNum() == 1;",
      "    if (self.GetDimNum() != 2 || (!compactRows && index.GetDimNum() != 2) || src.GetDimNum() != 2) {",
      "        return ge::GRAPH_FAILED;"
    ]
  },
  "hPlan": {
    "file": "optimized/op_host/scatter_reduce.cpp",
    "start": 50,
    "lines": [
      "    platform_ascendc::PlatformAscendC platform(context->GetPlatformInfo());",
      "    uint64_t ubBytes = 0;",
      "    platform.GetCoreMemSize(platform_ascendc::CoreMemType::UB, ubBytes);",
      "    const auto plan = scatter_reduce::Select(outputRows64, inputRows64, columns64, elementBytes, compactRows,",
      "                                             platform.GetCoreNumAiv(), ubBytes);",
      "    if (!plan.valid)"
    ]
  },
  "hSelf": {
    "file": "optimized/op_host/scatter_reduce.cpp",
    "start": 59,
    "lines": [
      "    const auto *attrs = context->GetAttrs();",
      "    const bool *includeSelf = attrs == nullptr ? nullptr : attrs->GetAttrPointer<bool>(0);",
      "    ScatterReduceTilingData tiling;",
      "    tiling.set_includeSelf(includeSelf != nullptr && *includeSelf ? 1U : 0U);",
      "    tiling.set_compactRows(compactRows ? 1U : 0U);"
    ]
  },
  "hKey": {
    "file": "optimized/op_host/scatter_reduce.cpp",
    "start": 71,
    "lines": [
      "    context->SetBlockDim(plan.cores);",
      "    const uint64_t tilingKey = rowVector",
      "                                   ? (dtype == ge::DT_FLOAT ? 12U : (dtype == ge::DT_FLOAT16 ? 13U : 14U))",
      "                               : atomic ? (dtype == ge::DT_FLOAT ? 1U : (dtype == ge::DT_FLOAT16 ? 4U : 5U))",
      "                                        : (dtype == ge::DT_FLOAT ? 0U : (dtype == ge::DT_FLOAT16 ? 2U : 3U));",
      "    context->SetTilingKey(tilingKey);"
    ]
  },
  "hWorkspace": {
    "file": "optimized/op_host/scatter_reduce.cpp",
    "start": 77,
    "lines": [
      "    auto workspace = context->GetWorkspaceSizes(1);",
      "    workspace[0] = platform.GetLibApiWorkSpaceSize() +",
      "                   (atomic ? outputElements64 * (2U * sizeof(int32_t) + elementBytes) : 0U);"
    ]
  },
  "hType": {
    "file": "optimized/op_host/scatter_reduce.cpp",
    "start": 100,
    "lines": [
      "    const auto dtype = context->GetInputDataType(0);",
      "    if ((dtype != DT_FLOAT && dtype != DT_FLOAT16 && dtype != DT_BF16) ||",
      "        context->GetInputDataType(1) != DT_INT64 || context->GetInputDataType(2) != dtype) {",
      "        return GRAPH_FAILED;",
      "    }",
      "    context->SetOutputDataType(0, dtype);"
    ]
  },
  "hFields": {
    "file": "optimized/op_host/scatter_reduce_tiling.h",
    "start": 9,
    "lines": [
      "TILING_DATA_FIELD_DEF(uint32_t, inputRows);",
      "TILING_DATA_FIELD_DEF(uint32_t, outputRows);",
      "TILING_DATA_FIELD_DEF(uint32_t, columns);",
      "TILING_DATA_FIELD_DEF(uint32_t, chunkLength);",
      "TILING_DATA_FIELD_DEF(uint32_t, tileLength);",
      "TILING_DATA_FIELD_DEF(uint32_t, includeSelf);",
      "TILING_DATA_FIELD_DEF(uint32_t, compactRows);"
    ]
  },
  "pReserve": {
    "file": "optimized/op_host/scatter_reduce_policy.h",
    "start": 88,
    "lines": [
      "    if (ub <= kRuntimeUbBytes)",
      "        return p;",
      "    ub -= kRuntimeUbBytes;",
      "    const uint64_t input = e * c, output = n * c;",
      "    const uint64_t alignment = kBlockBytes / bytes;",
      "    const bool aligned = output % alignment == 0;"
    ]
  },
  "pAtomic": {
    "file": "optimized/op_host/scatter_reduce_policy.h",
    "start": 94,
    "lines": [
      "    if (aligned && input <= uint64_t(INT32_MAX) / 2 && AtomicBytes(output, bytes) <= ub) {",
      "        p.algorithm = Algorithm::InputPartition;",
      "        p.reason = Reason::AtomicFits;",
      "        p.cores = std::min(cores, CeilDiv(input, kInputTile));",
      "        p.chunk = CeilDiv(input, p.cores);",
      "        p.ubBytes = AtomicBytes(output, bytes);",
      "        p.valid = true;"
    ]
  },
  "pAtomicBytes": {
    "file": "optimized/op_host/scatter_reduce_policy.h",
    "start": 57,
    "lines": [
      "inline uint64_t AtomicBytes(uint64_t output, uint64_t bytes)",
      "{",
      "    return BufferBytes(output * bytes) + 2 * BufferBytes(output * sizeof(int32_t)) +",
      "           BufferBytes(kInputTile * sizeof(int64_t)) + BufferBytes(kInputTile * bytes);",
      "}"
    ]
  },
  "pRow": {
    "file": "optimized/op_host/scatter_reduce_policy.h",
    "start": 106,
    "lines": [
      "    if (compactRows && n <= kExactFloatInteger) {",
      "        const uint64_t rowAlignment = kBlockBytes / Gcd(c * bytes, kBlockBytes);",
      "        const uint64_t groups = CeilDiv(n, rowAlignment);",
      "        const uint64_t desired = CeilDiv(groups, std::min(groups, cores)) * rowAlignment;"
    ]
  },
  "pSearch": {
    "file": "optimized/op_host/scatter_reduce_policy.h",
    "start": 112,
    "lines": [
      "        while (low < high) {",
      "            const uint64_t mid = (low + high + 1) / 2;",
      "            if (RowBytes(std::min(n, mid * rowAlignment), c, bytes) <= ub)",
      "                low = mid;",
      "            else",
      "                high = mid - 1;"
    ]
  },
  "pRowPlan": {
    "file": "optimized/op_host/scatter_reduce_policy.h",
    "start": 119,
    "lines": [
      "        if (low) {",
      "            p.layout = Layout::Rows;",
      "            p.chunk = std::min(n, low * rowAlignment);",
      "            p.tile = kIndexTile;",
      "            p.cores = std::min(cores, CeilDiv(n, p.chunk));",
      "            p.ubBytes = RowBytes(p.chunk, c, bytes);",
      "            p.valid = true;"
    ]
  },
  "pCapacity": {
    "file": "optimized/op_host/scatter_reduce_policy.h",
    "start": 130,
    "lines": [
      "    const uint64_t fixed = ElementBytes(0, bytes);",
      "    if (ub <= fixed)",
      "        return p;",
      "    const uint64_t capacity = (ub - fixed) / (bytes + sizeof(uint32_t)) / alignment * alignment;",
      "    if (!capacity)",
      "        return p;"
    ]
  },
  "pOwner": {
    "file": "optimized/op_host/scatter_reduce_policy.h",
    "start": 136,
    "lines": [
      "    p.cores = std::min(cores, CeilDiv(output, alignment));",
      "    p.chunk = std::min(capacity, AlignUp(CeilDiv(output, p.cores), alignment));",
      "    p.ubBytes = ElementBytes(p.chunk, bytes);",
      "    p.valid = p.ubBytes <= ub;",
      "    return p;"
    ]
  },
  "oChunk": {
    "file": "original/op_kernel/scatter_reduce.cpp",
    "start": 22,
    "lines": [
      "        const uint32_t outputElements = outputRows_ * columns_;",
      "        start_ = GetBlockIdx() * chunkLength;",
      "        localLength_ = start_ < outputElements",
      "            ? MinU32(chunkLength, outputElements - start_) : 0U;"
    ]
  },
  "oLoop": {
    "file": "original/op_kernel/scatter_reduce.cpp",
    "start": 40,
    "lines": [
      "        for (uint32_t offset = 0; offset < localLength_; offset += tileLength_) {",
      "            const uint32_t validLength = MinU32(tileLength_, localLength_ - offset);",
      "            Compute(output, offset, validLength);",
      "            CopyOut(output, offset, validLength);"
    ]
  },
  "oStart": {
    "file": "original/op_kernel/scatter_reduce.cpp",
    "start": 50,
    "lines": [
      "        const uint32_t outputRow = outputOffset / columns_;",
      "        const uint32_t column = outputOffset - outputRow * columns_;",
      "        float result = selfGm_.GetValue(outputOffset);",
      "        bool found = false;"
    ]
  },
  "oScan": {
    "file": "original/op_kernel/scatter_reduce.cpp",
    "start": 54,
    "lines": [
      "        for (uint32_t inputRow = 0; inputRow < inputRows_; ++inputRow) {",
      "            const uint32_t inputOffset = inputRow * columns_ + column;",
      "            const int64_t target = indexGm_.GetValue(inputOffset);",
      "            if (target != static_cast<int64_t>(outputRow)) {",
      "                continue;",
      "            }"
    ]
  },
  "oHit": {
    "file": "original/op_kernel/scatter_reduce.cpp",
    "start": 60,
    "lines": [
      "            const float value = srcGm_.GetValue(inputOffset);",
      "            if (!found || (result == result && (value != value || value > result))) {",
      "                result = value;",
      "            }",
      "            found = true;"
    ]
  },
  "oBuffer": {
    "file": "original/op_kernel/scatter_reduce.cpp",
    "start": 72,
    "lines": [
      "        for (uint32_t i = 0; i < validLength; ++i) {",
      "            output.SetValue(i, ReduceOne(start_ + offset + i));",
      "        }"
    ]
  },
  "oOut": {
    "file": "original/op_kernel/scatter_reduce.cpp",
    "start": 82,
    "lines": [
      "        const DataCopyExtParams copyParams = {",
      "            1, static_cast<uint32_t>(validLength * sizeof(float)), 0, 0, 0};",
      "        DataCopyPad(outGm_[start_ + offset], output, copyParams);",
      "        SetFlag<HardEvent::MTE3_S>(mte3ToScalar_);",
      "        WaitFlag<HardEvent::MTE3_S>(mte3ToScalar_);"
    ]
  },
  "gChunk": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 77,
    "lines": [
      "        for (; start_ < totalOutput; start_ += GetBlockNum() * chunkLength_) {",
      "            const uint32_t count = MinU32(chunkLength_, totalOutput - start_);",
      "            DataCopyPad(output, selfGm_[start_], {1, static_cast<uint32_t>(count * sizeof(T)), 0, 0, 0},",
      "                        {false, 0, 0, T(0)});"
    ]
  },
  "gStart": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 83,
    "lines": [
      "            for (uint32_t j = 0; j < count; ++j)",
      "                seen.SetValue(j, includeSelf_ ? 1U : 0U);"
    ]
  },
  "gTile": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 90,
    "lines": [
      "                DataCopyPad(indices, indexGm_[indexStart], {1, indexCount * 8U, 0, 0, 0},",
      "                            {false, 0, 0, int64_t(0)});",
      "                DataCopyPad(values, srcGm_[offset], {1, static_cast<uint32_t>(valid * sizeof(T)), 0, 0, 0},",
      "                            {false, 0, 0, T(0)});"
    ]
  },
  "gFilter": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 172,
    "lines": [
      "        const uint32_t firstRow = start_ / columns_;",
      "        const uint32_t endRow = (start_ + count - 1U) / columns_ + 1U;",
      "        CompareScalar(masks, target, float(int32_t(firstRow)), CMPMODE::GE, compareCount);",
      "        CompareScalar(masks[maskBytes], target, float(int32_t(endRow)), CMPMODE::LT, compareCount);"
    ]
  },
  "gGather": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 180,
    "lines": [
      "        uint64_t selected = 0;",
      "        GatherMask(selectedBuffer_.Get<int32_t>(), positionBuffer_.Get<int32_t>(),",
      "                   masks.ReinterpretCast<uint32_t>(), true, valid, {1, 1, 8, 0}, selected);",
      "        SetFlag<HardEvent::V_S>(vectorToScalar_);",
      "        WaitFlag<HardEvent::V_S>(vectorToScalar_);"
    ]
  },
  "gDirect": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 96,
    "lines": [
      "                uint32_t column = offset % columns_;",
      "                const uint64_t selected = filtered_ ? SelectOwned(valid, count) : valid;",
      "                for (uint32_t k = 0; k < selected; ++k) {",
      "                    const uint32_t j = filtered_ ? selectedBuffer_.Get<int32_t>().GetValue(k) : k;"
    ]
  },
  "gCheck": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 102,
    "lines": [
      "                    const uint32_t indexPos = compactRows_ ? (offset + j) / columns_ - indexStart : j;",
      "                    const int64_t row = indices.GetValue(indexPos);",
      "                    const uint64_t target = static_cast<uint64_t>(row) * columns_ + column;",
      "                    if (row >= 0 && row < outputRows_ && target >= start_ && target < start_ + count) {",
      "                        const uint32_t pos = static_cast<uint32_t>(target) - start_;"
    ]
  },
  "gHit": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 137,
    "lines": [
      "                        if (!seen.GetValue(pos) || (!previousIsNan && (valueIsNan || valueIsGreater))) {",
      "                            output.SetValue(pos, rawValue);",
      "                        }",
      "                        seen.SetValue(pos, 1);"
    ]
  },
  "gOut": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 148,
    "lines": [
      "            SetFlag<HardEvent::S_MTE3>(scalarToMte3_);",
      "            WaitFlag<HardEvent::S_MTE3>(scalarToMte3_);",
      "            DataCopyPad(outGm_[start_], output, {1, static_cast<uint32_t>(count * sizeof(T)), 0, 0, 0});",
      "            SetFlag<HardEvent::MTE3_S>(mte3ToScalar_);",
      "            WaitFlag<HardEvent::MTE3_S>(mte3ToScalar_);"
    ]
  },
  "aChunk": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 217,
    "lines": [
      "        totalInput_ = inputRows_ * columns_;",
      "        totalOutput_ = outputRows_ * columns_;",
      "        inputStart_ = GetBlockIdx() * inputChunk;",
      "        inputCount_ = inputStart_ < totalInput_ ? MinU32(inputChunk, totalInput_ - inputStart_) : 0;",
      "        tileLength_ = tileLength;"
    ]
  },
  "aLocal": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 275,
    "lines": [
      "            const uint32_t count = MinU32(kVectorChunk, totalOutput_ - offset);",
      "            Duplicate(partial[offset], T(-__builtin_inff()), count);",
      "            Duplicate(state[offset], kUnseen, count);",
      "            Duplicate(zeroBuffer_.Get<int32_t>()[offset], INT32_MAX, count);"
    ]
  },
  "aGlobal": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 308,
    "lines": [
      "            DataCopyPad(outGm_[start], partial, {1, static_cast<uint32_t>(count * sizeof(T)), 0, 0, 0});",
      "            DataCopyPad(stateGm_[start], state, {1, count * 4U, 0, 0, 0});",
      "            DataCopyPad(zeroGm_[start], zeroBuffer_.Get<int32_t>(), {1, count * 4U, 0, 0, 0});"
    ]
  },
  "aFirst": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 252,
    "lines": [
      "        InitLocal(partial, state);",
      "        InitGlobal(partial, state, values);",
      "        SyncAll<true>();",
      "        ReduceLocal(partial, state, indices, values);"
    ]
  },
  "aTile": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 329,
    "lines": [
      "            DataCopyPad(indices, indexGm_[indexStart], {1, indexCount * 8U, 0, 0, 0},",
      "                        {false, 0, 0, int64_t(0)});",
      "            DataCopyPad(values, srcGm_[offset], {1, static_cast<uint32_t>(valid * sizeof(T)), 0, 0, 0},",
      "                        {false, 0, 0, T(0)});",
      "            SetFlag<HardEvent::MTE2_S>(mte2ToScalar_);",
      "            WaitFlag<HardEvent::MTE2_S>(mte2ToScalar_);"
    ]
  },
  "aTarget": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 336,
    "lines": [
      "            for (uint32_t j = 0; j < valid; ++j) {",
      "                const int64_t row = indices.GetValue(compactRows_ ? (offset + j) / columns_ - indexStart : j);",
      "                if (row >= 0 && row < outputRows_) {",
      "                    const uint32_t target = static_cast<uint32_t>(row) * columns_ + column;",
      "                    const T value = values.GetValue(j);"
    ]
  },
  "aZero": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 374,
    "lines": [
      "                    if ((bits & magnitude) == 0) {",
      "                        const uint32_t sign = bits >> (IsSameType<T, float>::value ? 31 : 15);",
      "                        const int32_t code = static_cast<int32_t>((offset + j) * 2U + sign);",
      "                        auto zeros = zeroBuffer_.Get<int32_t>();",
      "                        if (code < zeros.GetValue(target))",
      "                            zeros.SetValue(target, code);"
    ]
  },
  "aState": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 265,
    "lines": [
      "    static constexpr int32_t kUnseen = 0;",
      "    static constexpr int32_t kNegativeInfOnly = 1;",
      "    static constexpr int32_t kFinite = 2;",
      "    static constexpr int32_t kPositiveInf = 3;",
      "    static constexpr int32_t kNan = 4;"
    ]
  },
  "aNan": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 381,
    "lines": [
      "                    if (valueIsNan) {",
      "                        state.SetValue(target, kNan);",
      "                    } else if (valueIsPositiveInf) {",
      "                        partial.SetValue(target, value);",
      "                        if (state.GetValue(target) < kPositiveInf)",
      "                            state.SetValue(target, kPositiveInf);"
    ]
  },
  "aValue": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 388,
    "lines": [
      "                        if (valueIsGreater)",
      "                            partial.SetValue(target, value);",
      "                        const int32_t valueState = valueIsNegativeInf ? kNegativeInfOnly : kFinite;",
      "                        if (state.GetValue(target) < valueState)",
      "                            state.SetValue(target, valueState);"
    ]
  },
  "aMax": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 407,
    "lines": [
      "        SetAtomicMax<T>();",
      "        DataCopyPad(outGm_, partial, {1, static_cast<uint32_t>(totalOutput_ * sizeof(T)), 0, 0, 0});",
      "        SetAtomicNone();",
      "        SetAtomicMax<int32_t>();",
      "        DataCopyPad(stateGm_, state, {1, totalOutput_ * 4U, 0, 0, 0});",
      "        SetAtomicNone();"
    ]
  },
  "aMin": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 413,
    "lines": [
      "        SetAtomicMin<int32_t>();",
      "        DataCopyPad(zeroGm_, zeroBuffer_.Get<int32_t>(), {1, totalOutput_ * 4U, 0, 0, 0});",
      "        SetAtomicNone();"
    ]
  },
  "aSecond": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 255,
    "lines": [
      "        ReduceLocal(partial, state, indices, values);",
      "        MergePartials(partial, state);",
      "        SyncAll<true>();",
      "        Finalize(partial, state, values);"
    ]
  },
  "aPartition": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 422,
    "lines": [
      "        const uint32_t alignment = 32U / sizeof(T);",
      "        const uint32_t groups = (totalOutput_ + alignment - 1U) / alignment;",
      "        const uint32_t chunk = (groups + GetBlockNum() - 1U) / GetBlockNum() * alignment;",
      "        const uint32_t ownedStart = GetBlockIdx() * chunk;",
      "        const uint32_t ownedCount = ownedStart < totalOutput_ ? MinU32(chunk, totalOutput_ - ownedStart) : 0;"
    ]
  },
  "aRead": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 430,
    "lines": [
      "            DataCopyPad(output, outGm_[globalOffset], {1, static_cast<uint32_t>(valid * sizeof(T)), 0, 0, 0},",
      "                        {false, 0, 0, T(0)});",
      "            DataCopyPad(state, stateGm_[globalOffset], {1, valid * 4U, 0, 0, 0}, {false, 0, 0, int32_t(0)});",
      "            DataCopyPad(zeroBuffer_.Get<int32_t>(), zeroGm_[globalOffset], {1, valid * 4U, 0, 0, 0},",
      "                        {false, 0, 0, int32_t(0)});"
    ]
  },
  "aRestore": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 445,
    "lines": [
      "                const int32_t itemState = state.GetValue(j);",
      "                if (itemState == kUnseen)",
      "                    output.SetValue(j, self.GetValue(j));",
      "                else if (itemState == kNegativeInfOnly)",
      "                    output.SetValue(j, T(-__builtin_inff()));"
    ]
  },
  "aInf": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 450,
    "lines": [
      "                else if (itemState == kPositiveInf)",
      "                    output.SetValue(j, T(__builtin_inff()));",
      "                else if (itemState == kNan)",
      "                    output.SetValue(j, T(__builtin_nanf(\"\")));"
    ]
  },
  "aSign": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 460,
    "lines": [
      "                if (itemState == kFinite && magnitude == 0) {",
      "                    const int32_t code = zeroBuffer_.Get<int32_t>().GetValue(j);",
      "                    if constexpr (IsSameType<T, float>::value) {",
      "                        output.template ReinterpretCast<uint32_t>().SetValue(j, uint32_t(code & 1) << 31);"
    ]
  },
  "aSelf": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 490,
    "lines": [
      "                    }",
      "                    if (selfIsNan || (!outputIsNan && selfIsGreaterOrEqual)) {",
      "                        output.SetValue(j, self.GetValue(j));",
      "                    }"
    ]
  },
  "aOut": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 496,
    "lines": [
      "            SetFlag<HardEvent::S_MTE3>(scalarToMte3_);",
      "            WaitFlag<HardEvent::S_MTE3>(scalarToMte3_);",
      "            DataCopyPad(outGm_[globalOffset], output, {1, static_cast<uint32_t>(valid * sizeof(T)), 0, 0, 0});",
      "            SetFlag<HardEvent::MTE3_S>(mte3ToScalar_);",
      "            WaitFlag<HardEvent::MTE3_S>(mte3ToScalar_);"
    ]
  },
  "keyRow": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 523,
    "lines": [
      "    if (TILING_KEY_IS(12)) {",
      "        ScatterReduceRowOwnerKernel<float> kernel;",
      "        kernel.Init(self, index, src, out, tilingData.inputRows, tilingData.outputRows, tilingData.columns,",
      "                    tilingData.chunkLength, tilingData.tileLength, tilingData.includeSelf != 0);",
      "        kernel.Process();"
    ]
  },
  "keyAtomic": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 538,
    "lines": [
      "    } else if (TILING_KEY_IS(1)) {",
      "        KERNEL_TASK_TYPE(1, KERNEL_TYPE_MIX_AIV_1_0);",
      "        ScatterReduceAtomicKernel<float> kernel;",
      "        kernel.Init(self, index, src, out, GetUserWorkspace(workspace), tilingData.inputRows,",
      "                    tilingData.outputRows, tilingData.columns, tilingData.chunkLength, tilingData.tileLength,",
      "                    tilingData.includeSelf != 0, tilingData.compactRows != 0);"
    ]
  },
  "keyOwner": {
    "file": "optimized/op_kernel/scatter_reduce.cpp",
    "start": 559,
    "lines": [
      "    } else if (TILING_KEY_IS(0)) {",
      "        ScatterReduceOwnerKernel<float> kernel;",
      "        kernel.Init(self, index, src, out, tilingData.inputRows, tilingData.outputRows, tilingData.columns,",
      "                    tilingData.chunkLength, tilingData.tileLength, tilingData.includeSelf != 0,",
      "                    tilingData.compactRows != 0);",
      "        kernel.Process();"
    ]
  },
  "rStride": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 17,
    "lines": [
      "        rowsPerTask_ = rowsPerTask;",
      "        stride_ = (channels + 63U) / 64U * 64U;",
      "        includeSelf_ = includeSelf;"
    ]
  },
  "rTask": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 54,
    "lines": [
      "        CreateVecIndex(pos_.Get<int32_t>(), int32_t(0), indexTile_);",
      "        const uint32_t tasks = (nodes_ + rowsPerTask_ - 1) / rowsPerTask_;",
      "        for (uint32_t task = GetBlockIdx(); task < tasks; task += GetBlockNum()) {",
      "            const uint32_t first = task * rowsPerTask_;",
      "            const uint32_t rows = MinU32(rowsPerTask_, nodes_ - first);"
    ]
  },
  "rSelf": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 61,
    "lines": [
      "            DataCopyPad(acc_.Get<T>(), self_[uint64_t(first) * columns_],",
      "                        {static_cast<uint16_t>(rows), uint32_t(columns_ * sizeof(T)), 0, gapBlocks, 0},",
      "                        {false, 0, 0, T(0)});",
      "            SyncMV();",
      "            Duplicate(seen, includeSelf_ ? 1U : 0U, (rows + 7U) / 8U * 8U);"
    ]
  },
  "rIndex": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 70,
    "lines": [
      "                SyncVM();",
      "                DataCopyPad(indices, index_[base], {1, count * 8U, 0, 0, 0}, {false, 0, 0, int64_t(0)});",
      "                SyncMV();",
      "                Cast(converted, indices, RoundMode::CAST_RINT, count);",
      "                PipeBarrier<PIPE_V>();"
    ]
  },
  "rFilter": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 75,
    "lines": [
      "                CompareScalar(im0_.Get<uint8_t>(), converted, float(int32_t(first)), CMPMODE::GE, aligned);",
      "                CompareScalar(im1_.Get<uint8_t>(), converted, float(int32_t(first + rows)), CMPMODE::LT,",
      "                              aligned);",
      "                PipeBarrier<PIPE_V>();",
      "                And(im0_.Get<uint16_t>(), im0_.Get<uint16_t>(), im1_.Get<uint16_t>(), indexTile_ / 16);"
    ]
  },
  "rGather": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 125,
    "lines": [
      "        uint64_t kept = 0;",
      "        GatherMask(selected_.Get<int32_t>(), pos_.Get<int32_t>(), im0_.Get<uint32_t>(), true, count,",
      "                   {1, 1, 8, 0}, kept);",
      "        SetFlag<HardEvent::V_S>(vs_);",
      "        WaitFlag<HardEvent::V_S>(vs_);"
    ]
  },
  "rLoad": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 83,
    "lines": [
      "                    const uint32_t position = selected.GetValue(k);",
      "                    const uint32_t row = static_cast<uint32_t>(indices.GetValue(position)) - first;",
      "                    const uint32_t offset = row * stride_;",
      "                    SyncVM();",
      "                    DataCopyPad(value_.Get<T>(), src_[uint64_t(base + position) * columns_],",
      "                                {1, uint32_t(columns_ * sizeof(T)), 0, 0, 0}, {false, 0, 0, T(0)});"
    ]
  },
  "rFirst": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 90,
    "lines": [
      "                    if (seen.GetValue(row) == 0) {",
      "                        DataCopy(acc_.Get<T>()[offset], value_.Get<T>(), stride_);",
      "                        seen.SetValue(row, 1);",
      "                    } else {",
      "                        Update(offset, stride_);"
    ]
  },
  "rCmp": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 148,
    "lines": [
      "        Compare(m0_.Get<uint8_t>(), v, a, CMPMODE::GT, count);",
      "        Compare(m1_.Get<uint8_t>(), v, v, CMPMODE::EQ, count);",
      "        Compare(m2_.Get<uint8_t>(), a, a, CMPMODE::EQ, count);",
      "        PipeBarrier<PIPE_V>();"
    ]
  },
  "rMask": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 153,
    "lines": [
      "        Not(m1_.Get<uint16_t>(), m1_.Get<uint16_t>(), count / 16);",
      "        PipeBarrier<PIPE_V>();",
      "        Or(m0_.Get<uint16_t>(), m0_.Get<uint16_t>(), m1_.Get<uint16_t>(), count / 16);",
      "        PipeBarrier<PIPE_V>();",
      "        And(m0_.Get<uint16_t>(), m0_.Get<uint16_t>(), m2_.Get<uint16_t>(), count / 16);",
      "        PipeBarrier<PIPE_V>();"
    ]
  },
  "rUpdate": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 159,
    "lines": [
      "        if constexpr (IsSameType<T, float>::value) {",
      "            Select(acc_.Get<float>()[offset], m0_.Get<uint8_t>(), value_.Get<float>(),",
      "                   acc_.Get<float>()[offset], SELMODE::VSEL_TENSOR_TENSOR_MODE, count);"
    ]
  },
  "rOut": {
    "file": "optimized/op_kernel/scatter_reduce_row_owner.h",
    "start": 101,
    "lines": [
      "            SetFlag<HardEvent::V_MTE3>(vo_);",
      "            WaitFlag<HardEvent::V_MTE3>(vo_);",
      "            DataCopyPad(out_[uint64_t(first) * columns_], acc_.Get<T>(),",
      "                        {static_cast<uint16_t>(rows), uint32_t(columns_ * sizeof(T)), gapBlocks, 0, 0});",
      "            SetFlag<HardEvent::MTE3_V>(ov_);",
      "            WaitFlag<HardEvent::MTE3_V>(ov_);"
    ]
  }
};
