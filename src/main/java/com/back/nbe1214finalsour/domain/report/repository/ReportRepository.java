package com.back.nbe1214finalsour.domain.report.repository;

import com.back.nbe1214finalsour.domain.report.entity.Report;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ReportRepository extends JpaRepository<Report, Long> {
}
