package com.back.nbe1214finalsour.domain.report.dto;

import com.back.nbe1214finalsour.domain.report.entity.ReportReason;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

public record ReportCreateRequest(
        @NotNull @Positive Long reportedUserId,
        @NotNull ReportReason reason,
        @Size(max = 1000) String description) {
}
